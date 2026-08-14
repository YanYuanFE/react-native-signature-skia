# react-native-signature-skia

✍️ Headless, WebView-free signature pad for React Native and Expo, powered by
[@shopify/react-native-skia](https://shopify.github.io/react-native-skia/).

The drawing algorithm is ported from
[signature_pad](https://github.com/szimek/signature_pad) (velocity-based
variable-width strokes), and the point-data format is wire-compatible with
[react-native-signature-canvas](https://github.com/YanYuanFE/react-native-signature-canvas) —
but the API is rethought for native rendering instead of mirroring the WebView
bridge.

- Works in **Expo Go** (Skia is bundled), Expo dev builds and bare React Native
- **Headless**: the component is just the drawing surface — buttons, labels,
  layout and styling are yours
- **Synchronous API**: `toDataURL()` returns the signature; no message
  callbacks
- Export to PNG / JPEG / WEBP / SVG base64 data URLs, with optional
  whitespace trimming
- Undo / redo / erase / point-data import & export

## Design philosophy

The library only does what an app cannot easily do from the outside:

| Provided | Why it must be built in |
| --- | --- |
| Velocity-based smooth strokes | The core product |
| `toDataURL` / `toData` / `fromData` | Needs the internal canvas & point data |
| `undo` / `redo` / `clear` / `isEmpty` | Operates on internal stroke state |
| `mode="erase"` | Needs blend-mode integration in the stroke layer |
| `backgroundColor` prop | Must be baked into exports (JPEG has no alpha) and protected from erase |
| `dataURL` loading | Composited with strokes and included in exports |

Everything else is deliberately left out: buttons and footers (call the ref
from your own UI), background/overlay decoration images (position RN `<Image>`
around the pad — they were never part of the export anyway), auto-clear
(one line in your save handler), loading states (there is no load phase).

## Installation

```sh
npx expo install @shopify/react-native-skia
npm install react-native-signature-skia
```

## Usage

```tsx
import { useRef, useState } from "react";
import { Button, Text, View } from "react-native";
import SignaturePad, {
  PadState,
  SignaturePadRef,
} from "react-native-signature-skia";

export default function Sign() {
  const ref = useRef<SignaturePadRef>(null);
  const [pad, setPad] = useState<PadState>({
    isEmpty: true,
    canUndo: false,
    canRedo: false,
  });

  const save = () => {
    const dataURL = ref.current?.toDataURL({ trim: true });
    if (dataURL) {
      console.log(dataURL); // "data:image/png;base64,..."
    }
  };

  return (
    <View style={{ flex: 1, padding: 16 }}>
      <SignaturePad
        ref={ref}
        style={{ flex: 1, borderWidth: 1, borderColor: "#e8e8e8" }}
        penColor="black"
        backgroundColor="white"
        onChange={setPad}
      />
      {/* Your UI, your layout, your styling: */}
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Button title="Clear" onPress={() => ref.current?.clear()} />
        <Button title="Undo" disabled={!pad.canUndo} onPress={() => ref.current?.undo()} />
        <Button title="Redo" disabled={!pad.canRedo} onPress={() => ref.current?.redo()} />
        <Button title="Save" disabled={pad.isEmpty} onPress={save} />
      </View>
    </View>
  );
}
```

## Props

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `penColor` | string | `"black"` | Stroke color |
| `backgroundColor` | string | transparent | Canvas background, baked into exports, immune to erase |
| `minWidth` / `maxWidth` | number | `0.5` / `2.5` | Stroke width range (velocity-based) |
| `minDistance` | number | `5` | Minimum distance between recorded points |
| `dotSize` | number | `(minWidth+maxWidth)/2` | Radius of single-tap dots |
| `mode` | `"draw" \| "erase"` | `"draw"` | Erase removes signature content only |
| `dataURL` | string | — | Base64 image loaded as the signature; replaces strokes when it changes |
| `style` | ViewStyle | — | Container style (size the pad here) |
| `onBegin` / `onEnd` | () => void | — | Stroke start/finish (e.g. lock a parent ScrollView) |
| `onChange` | (state: PadState) => void | — | Fired on mount and whenever strokes change; `{ isEmpty, canUndo, canRedo }` drives your buttons |

## Ref methods

| Method | Returns | Description |
| --- | --- | --- |
| `toDataURL(options?)` | `string \| null` | Export; `null` while empty. Options: `imageType` (`"image/png"` default, `"image/jpeg"`, `"image/webp"`, `"image/svg+xml"`), `quality` (0–1, jpeg/webp), `trim` (crop blank margins, raster only) |
| `toData()` | `PointGroup[]` | Raw point groups, signature_pad-compatible |
| `fromData(groups)` | void | Replay stored point groups |
| `clear()` / `undo()` / `redo()` | void | Stroke-set mutations; observe results via `onChange` |
| `isEmpty()` | boolean | No strokes and no loaded `dataURL` |

## Migrating from react-native-signature-canvas

| WebView API | Here |
| --- | --- |
| `readSignature()` + `onOK` / `onEmpty` | `const url = ref.toDataURL()` (`null` = empty) |
| `imageType` / `trimWhitespace` props | `toDataURL({ imageType, trim })` |
| `autoClear` | Call `ref.clear()` after saving |
| `getData()` + `onGetData` | `const data = ref.toData()` (same JSON shape) |
| `draw()` / `erase()` | `mode` prop |
| `changePenColor` / `changePenSize` | `penColor` / `minWidth` / `maxWidth` props |
| `onClear` / `onUndo` / `onRedo` / `onDraw` / `onErase` / `onChangePen*` | `onChange` |
| Built-in footer, `clearText` / `confirmText` / `descriptionText`, `webStyle` | Your own components |
| `bgSrc` / `overlaySrc` | RN `<Image>` around the pad (they never appeared in exports) |
| `onLoadEnd`, `loadingOverlayProps`, `onError`, `reinitialize()` | Not needed — there is no WebView to load or lose |

Stored signatures keep working: `toData()` / `fromData()` use the same
point-group format as the WebView version, and `dataURL` accepts previously
exported base64 images.

## Requirements

Peer dependencies: `@shopify/react-native-skia` >= 1.0, `react-native` >= 0.71.
The package ships TypeScript source (consumed by Metro directly), so it
requires a Metro-based toolchain — which every React Native / Expo app uses.

## Development

```sh
npm install
npm test           # algorithm port vs. verbatim signature_pad reference
npm run typecheck
```

## License

MIT
