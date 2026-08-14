import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  PanResponder,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  Canvas,
  Fill,
  Group,
  Image as SkiaImage,
  ImageFormat,
  Path,
  Skia,
  useCanvasRef,
  type SkImage,
  type SkPath,
} from "@shopify/react-native-skia";

import {
  Point,
  StrokeBuilder,
  curveCircles,
  replayGroup,
  dataToSVG,
  type CompositeOperation,
  type PointGroup,
} from "./algorithm";
import { imageFromDataURL, trimImage } from "./export";

export type ExportImageType =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/svg+xml";

export interface ExportOptions {
  /** Default "image/png". */
  imageType?: ExportImageType;
  /** 0–1, canvas-style; jpeg/webp only. Default 0.92. */
  quality?: number;
  /** Crop blank margins. Raster formats only — ignored for SVG. */
  trim?: boolean;
}

export interface PadState {
  isEmpty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

export interface SignaturePadProps {
  penColor?: string;
  /**
   * Canvas background. A prop (not just container styling) because it is
   * baked into exports (JPEG has no transparency) and erase must not
   * punch holes through it. Default: transparent.
   */
  backgroundColor?: string;
  minWidth?: number;
  maxWidth?: number;
  /** Minimum distance between recorded points. */
  minDistance?: number;
  /** Radius of single-tap dots. Default (minWidth + maxWidth) / 2. */
  dotSize?: number | null;
  mode?: "draw" | "erase";
  /** Base64 image loaded as the signature; replaces strokes when it changes. */
  dataURL?: string;
  style?: StyleProp<ViewStyle>;
  onBegin?: () => void;
  onEnd?: () => void;
  /** Fired on mount and whenever the stroke set changes (draw/undo/redo/clear/fromData). */
  onChange?: (state: PadState) => void;
}

export interface SignaturePadRef {
  /** Export as a base64 data URL. Returns null while the pad is empty. */
  toDataURL: (options?: ExportOptions) => string | null;
  /** Point-group data, wire-compatible with signature_pad / the WebView lib. */
  toData: () => PointGroup[];
  fromData: (pointGroups: PointGroup[]) => void;
  clear: () => void;
  undo: () => void;
  redo: () => void;
  isEmpty: () => boolean;
}

interface Stroke {
  group: PointGroup;
  path: SkPath;
}

interface LiveStroke {
  group: PointGroup;
  path: SkPath;
  builder: StrokeBuilder;
}

const buildPathForGroup = (group: PointGroup): SkPath => {
  const path = Skia.Path.Make();
  const { curves, dot } = replayGroup(group);
  if (dot) {
    path.addCircle(dot.x, dot.y, dot.r);
  }
  for (const curve of curves) {
    for (const c of curveCircles(curve)) {
      path.addCircle(c.x, c.y, c.r);
    }
  }
  return path;
};

const SignaturePad = forwardRef<SignaturePadRef, SignaturePadProps>(
  (
    {
      penColor = "black",
      backgroundColor = "",
      minWidth = 0.5,
      maxWidth = 2.5,
      minDistance = 5,
      dotSize = null,
      mode = "draw",
      dataURL = "",
      style = null,
      onBegin,
      onEnd,
      onChange,
    },
    ref
  ) => {
    const canvasRef = useCanvasRef();
    const [strokes, setStrokes] = useState<Stroke[]>([]);
    const [signatureImage, setSignatureImage] = useState<SkImage | null>(null);
    const [size, setSize] = useState({ width: 0, height: 0 });
    const [, bump] = useReducer((c: number) => c + 1, 0);

    const liveRef = useRef<LiveStroke | null>(null);
    const historyRef = useRef<PointGroup[]>([]);

    // Pen config lives in refs so gesture handlers always read the latest
    // values without being recreated mid-stroke.
    const penRef = useRef({
      color: penColor,
      min: minWidth,
      max: maxWidth,
      dot: dotSize,
      minDistance,
      mode: (mode === "erase"
        ? "destination-out"
        : "source-over") as CompositeOperation,
    });
    penRef.current = {
      color: penColor || "black",
      min: minWidth,
      max: maxWidth,
      dot: dotSize,
      minDistance,
      mode: mode === "erase" ? "destination-out" : "source-over",
    };

    const strokesRef = useRef(strokes);
    strokesRef.current = strokes;
    const signatureImageRef = useRef(signatureImage);
    signatureImageRef.current = signatureImage;
    const sizeRef = useRef(size);
    sizeRef.current = size;
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useEffect(() => {
      setSignatureImage(dataURL ? imageFromDataURL(dataURL) : null);
    }, [dataURL]);

    // Single change notification for the custom UI around the pad
    // (enable/disable save, undo, redo buttons...). Also fires once on mount.
    useEffect(() => {
      onChangeRef.current?.({
        isEmpty: strokes.length === 0 && !signatureImage,
        canUndo: strokes.length > 0,
        canRedo: historyRef.current.length > 0,
      });
    }, [strokes, signatureImage]);

    const isEmpty = useCallback(
      () => strokesRef.current.length === 0 && !signatureImageRef.current,
      []
    );

    // --- drawing (port of _strokeBegin/_strokeUpdate/_strokeEnd) ------------

    const addPointToLive = useCallback((x: number, y: number, time: number) => {
      const live = liveRef.current;
      if (!live) {
        return;
      }
      const point = new Point(x, y, time);
      const points = live.group.points;
      const last = points.length > 0 ? points[points.length - 1] : null;
      if (
        last &&
        point.distanceTo(new Point(last.x, last.y, last.time)) <=
          penRef.current.minDistance
      ) {
        return;
      }
      const curve = live.builder.addPoint(point);
      if (!last) {
        live.path.addCircle(point.x, point.y, live.group.dotSize);
      } else if (curve) {
        for (const c of curveCircles(curve)) {
          live.path.addCircle(c.x, c.y, c.r);
        }
      }
      points.push({ x: point.x, y: point.y, time: point.time });
      bump();
    }, []);

    const startStroke = useCallback(
      (e: GestureResponderEvent) => {
        const { locationX, locationY, timestamp } = e.nativeEvent;
        const { color, min, max, dot, mode: op } = penRef.current;
        const resolvedDot = dot || (min + max) / 2;
        const group: PointGroup = {
          color,
          dotSize: resolvedDot,
          minWidth: min,
          maxWidth: max,
          compositeOperation: op,
          points: [],
        };
        historyRef.current = [];
        liveRef.current = {
          group,
          path: Skia.Path.Make(),
          builder: new StrokeBuilder({
            minWidth: min,
            maxWidth: max,
            dotSize: resolvedDot,
          }),
        };
        addPointToLive(locationX, locationY, timestamp);
        onBegin?.();
      },
      [addPointToLive, onBegin]
    );

    const moveStroke = useCallback(
      (e: GestureResponderEvent) => {
        const { locationX, locationY, timestamp } = e.nativeEvent;
        addPointToLive(locationX, locationY, timestamp);
      },
      [addPointToLive]
    );

    const endStroke = useCallback(() => {
      const live = liveRef.current;
      liveRef.current = null;
      if (live && live.group.points.length > 0) {
        setStrokes((prev) => [...prev, { group: live.group, path: live.path }]);
      }
      onEnd?.();
    }, [onEnd]);

    // Recreated every render on purpose: handlers always close over fresh
    // callbacks, and responder ownership survives re-renders.
    const panResponder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: startStroke,
      onPanResponderMove: moveStroke,
      onPanResponderRelease: endStroke,
      onPanResponderTerminate: endStroke,
    });

    // --- imperative API ------------------------------------------------------

    const toDataURL = useCallback(
      (options?: ExportOptions): string | null => {
        if (isEmpty()) {
          return null;
        }
        const imageType = options?.imageType ?? "image/png";
        if (imageType === "image/svg+xml") {
          return dataToSVG(
            strokesRef.current.map((s) => s.group),
            sizeRef.current.width,
            sizeRef.current.height
          );
        }
        let image = canvasRef.current?.makeImageSnapshot();
        if (!image) {
          return null;
        }
        if (options?.trim) {
          image = trimImage(image);
        }
        const format =
          imageType === "image/jpeg"
            ? ImageFormat.JPEG
            : imageType === "image/webp"
              ? ImageFormat.WEBP
              : ImageFormat.PNG;
        const quality = Math.round((options?.quality ?? 0.92) * 100);
        return `data:${imageType};base64,${image.encodeToBase64(format, quality)}`;
      },
      [isEmpty, canvasRef]
    );

    const clear = useCallback(() => {
      liveRef.current = null;
      setStrokes([]);
      setSignatureImage(null);
    }, []);

    const undo = useCallback(() => {
      setStrokes((prev) => {
        if (prev.length === 0) {
          return prev;
        }
        historyRef.current.push(prev[prev.length - 1].group);
        return prev.slice(0, -1);
      });
    }, []);

    const redo = useCallback(() => {
      const group = historyRef.current.pop();
      if (group) {
        setStrokes((prev) => [
          ...prev,
          { group, path: buildPathForGroup(group) },
        ]);
      }
    }, []);

    const fromData = useCallback((pointGroups: PointGroup[]) => {
      historyRef.current = [];
      setStrokes(
        (pointGroups || []).map((group) => ({
          group,
          path: buildPathForGroup(group),
        }))
      );
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        toDataURL,
        toData: () => strokesRef.current.map((s) => s.group),
        fromData,
        clear,
        undo,
        redo,
        isEmpty,
      }),
      [toDataURL, fromData, clear, undo, redo, isEmpty]
    );

    // --- render --------------------------------------------------------------

    const onLayout = useCallback((e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      setSize({ width, height });
    }, []);

    const live = liveRef.current;
    const hasSize = size.width > 0 && size.height > 0;

    const renderStroke = (stroke: Stroke, key: React.Key, path: SkPath) => {
      const erasing = stroke.group.compositeOperation === "destination-out";
      return (
        <Path
          key={key}
          path={path}
          color={erasing ? "black" : stroke.group.color}
          blendMode={erasing ? "dstOut" : "srcOver"}
          style="fill"
        />
      );
    };

    return (
      <View
        style={[styles.container, style]}
        onLayout={onLayout}
        collapsable={false}
        {...panResponder.panHandlers}
      >
        <Canvas
          ref={canvasRef}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          {backgroundColor ? <Fill color={backgroundColor} /> : null}
          {/* Strokes live in their own layer so erase (dstOut) only removes
              signature content, never the background below. */}
          <Group layer>
            {signatureImage && hasSize ? (
              <SkiaImage
                image={signatureImage}
                x={0}
                y={0}
                width={size.width}
                height={size.height}
                fit="fill"
              />
            ) : null}
            {strokes.map((stroke, i) => renderStroke(stroke, i, stroke.path))}
            {live
              ? // copy() gives the renderer a fresh reference so the
                // in-progress stroke is re-recorded on every update
                renderStroke(live, "live", live.path.copy())
              : null}
          </Group>
        </Canvas>
      </View>
    );
  }
);

SignaturePad.displayName = "SignaturePad";

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "transparent",
  },
});

export default SignaturePad;
