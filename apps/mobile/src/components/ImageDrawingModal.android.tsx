import { requireNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { memo, useEffect, useEffectEvent, useRef, useState } from "react";
import { type GestureResponderEvent, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { G, Path } from "react-native-svg";

import {
  drawnImageFile,
  type DrawingTool,
  eraseMark,
  finishMark,
  fitImage,
  type ImageMark,
  type ImageView,
  type LiveMark,
  markPath,
  moveMark,
  pinchImage,
  type Size,
  startMark,
  toImagePoint,
} from "../lib/imageDrawing";
import type { AttachPreviewFile, MediaActionsSource } from "../lib/mediaActionsSource";
import { uuidv4 } from "../lib/uuid";
import { useMediaActions } from "../state/mediaActions";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { type AppSymbolName, SymbolView } from "./ui/AppSymbol";
import { AppText as Text } from "./ui/AppText";
import * as Dialog from "./ui/Dialog";

const nativeDrawing = () =>
  requireNativeModule<{
    readonly isSupported: boolean;
    readonly readSize: (uri: string) => Promise<readonly [number, number]>;
    readonly paint: (
      uri: string,
      output: string,
      jpeg: boolean,
      viewWidth: number,
      marks: readonly Pick<ImageMark, "path" | "color" | "width">[],
    ) => Promise<void>;
  }>("T3ImageDrawing");

export const canDrawOnImages = () => nativeDrawing().isSupported;

// Android refuses to show bitmaps above about 100 MB; past this, a scaled copy is shown instead.
const MAX_SHARP_PIXELS = 20_000_000;

const COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ffffff", "#000000"];

interface LoadedImage {
  readonly uri: string;
  readonly size: Size;
  readonly dispose: () => void;
}

const Mark = memo(function Mark(props: {
  readonly path: string;
  readonly color: string;
  readonly width: number;
}) {
  return (
    <Path
      d={props.path}
      stroke={props.color}
      strokeWidth={props.width}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  );
});

/** One finger draws, two fingers zoom and move. */
function DrawingCanvas(props: {
  readonly image: LoadedImage;
  readonly tool: DrawingTool;
  readonly color: string;
  readonly marks: readonly ImageMark[];
  readonly disabled: boolean;
  readonly onMarks: (marks: readonly ImageMark[]) => void;
}) {
  const gt = useGT();
  const { size } = props.image;
  const [screen, setScreen] = useState<Size | null>(null);
  const [view, setView] = useState<ImageView | null>(null);
  const [live, setLive] = useState<LiveMark | null>(null);
  // Several touch events can arrive before a render, so gestures read the newest values from here.
  const gesture = useRef<{
    view: ImageView | null;
    live: LiveMark | null;
    pinch: readonly [{ x: number; y: number }, { x: number; y: number }] | null;
    /** After a pinch the finger still down draws nothing. */
    pinched: boolean;
    nextId: number;
  }>({ view: null, live: null, pinch: null, pinched: false, nextId: 1 });

  const showView = (next: ImageView) => {
    gesture.current.view = next;
    setView(next);
  };
  const showLive = (next: LiveMark | null) => {
    gesture.current.live = next;
    setLive(next);
  };
  const touchesOf = (event: GestureResponderEvent) =>
    event.nativeEvent.touches.map(({ locationX, locationY }) => ({ x: locationX, y: locationY }));

  const onTouch = (event: GestureResponderEvent) => {
    const state = gesture.current;
    if (!state.view || !screen) return;
    const [first, second] = touchesOf(event);
    if (!first) return;
    if (second) {
      const fingers = [first, second] as const;
      if (state.live) showLive(null);
      if (state.pinch) showView(pinchImage(state.view, state.pinch, fingers, size, screen));
      state.pinch = fingers;
      state.pinched = true;
      return;
    }
    state.pinch = null;
    if (state.pinched || !state.live) return;
    showLive(moveMark(state.live, toImagePoint(first, state.view)));
  };

  const onStart = (event: GestureResponderEvent) => {
    const state = gesture.current;
    const touches = touchesOf(event);
    if (touches.length !== 1) {
      onTouch(event);
      return;
    }
    state.pinch = null;
    state.pinched = false;
    if (!state.view || props.disabled) return;
    const at = toImagePoint(touches[0]!, state.view);
    if (props.tool === "erase") {
      const next = eraseMark(props.marks, at, state.view);
      if (next !== props.marks) props.onMarks(next);
      return;
    }
    showLive(startMark(props.tool, at, props.color, state.view));
  };

  const onEnd = () => {
    const state = gesture.current;
    state.pinch = null;
    if (!state.live) return;
    const mark = finishMark(state.live, size, state.nextId);
    showLive(null);
    if (!mark) return;
    state.nextId += 1;
    props.onMarks([...props.marks, mark]);
  };

  const livePath = live && markPath(live, size);
  // Laid out at its fitted size: a view as large as the photo would load every pixel of a huge one.
  const fitted = screen && fitImage(size, screen).scale;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={gt`Drawing area. One finger draws, two fingers zoom and move.`}
      className="flex-1 overflow-hidden"
      onLayout={({ nativeEvent: { layout } }) => {
        const next = { width: layout.width, height: layout.height };
        if (next.width <= 0 || next.height <= 0) return;
        setScreen(next);
        showView(fitImage(size, next));
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderStart={onStart}
      onResponderMove={onTouch}
      onResponderEnd={(event) => {
        // One finger of a pinch lifted: start over from the fingers still down.
        gesture.current.pinch = null;
        if (event.nativeEvent.touches.length === 0) onEnd();
      }}
      onResponderTerminate={() => {
        gesture.current.pinch = null;
        showLive(null);
      }}
    >
      {view && screen && fitted ? (
        <View pointerEvents="none" style={{ position: "absolute", inset: 0 }}>
          <Image
            source={{ uri: props.image.uri }}
            allowDownscaling={size.width * size.height > MAX_SHARP_PIXELS}
            contentFit="fill"
            accessible={false}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: size.width * fitted,
              height: size.height * fitted,
              transformOrigin: "0 0",
              transform: [
                { translateX: view.x },
                { translateY: view.y },
                { scale: view.scale / fitted },
              ],
            }}
          />
          <Svg width={screen.width} height={screen.height}>
            <G transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
              {props.marks.map((mark) => (
                <Mark key={mark.id} path={mark.path} color={mark.color} width={mark.width} />
              ))}
            </G>
          </Svg>
          {/* Its own layer: an Svg repaints all its paths when one changes, here on every move. */}
          {live && livePath ? (
            <Svg
              width={screen.width}
              height={screen.height}
              style={{ position: "absolute", left: 0, top: 0 }}
            >
              <G transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
                <Mark path={livePath} color={live.color} width={live.width} />
              </G>
            </Svg>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Draws on a sent image. The original stays; the marked copy goes into the message. */
export function ImageDrawingModal(props: {
  readonly source: MediaActionsSource;
  readonly onAttachFile: AttachPreviewFile;
  readonly onCancel: () => void;
  readonly onAdded: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { loadFile, attachCopy } = useMediaActions(props.source, undefined, {
    onAttachFile: props.onAttachFile,
  });
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [tool, setTool] = useState<DrawingTool>("draw");
  const [color, setColor] = useState(COLORS[0]!);
  // Every step so far; undo goes back one.
  const [history, setHistory] = useState<readonly (readonly ImageMark[])[]>([[]]);
  const [adding, setAdding] = useState(false);
  const marks = history.at(-1)!;

  const load = useEffectEvent(async (signal: AbortSignal) => {
    const file = await loadFile(signal);
    if (!file) return null;
    try {
      const [width, height] = await nativeDrawing().readSize(file.uri);
      return { uri: file.uri, size: { width, height }, dispose: () => file.dispose() };
    } catch (error) {
      file.dispose();
      throw error;
    }
  });
  const onLoadFailed = useEffectEvent(() => {
    Dialog.alert(gt`This image cannot be drawn on`, gt`Check your connection and try again.`);
    props.onCancel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the image file once for this drawing and deletes the temporary copy when it closes
  useEffect(() => {
    const controller = new AbortController();
    let loaded: LoadedImage | null = null;
    void load(controller.signal)
      .catch(() => null)
      .then((result) => {
        if (controller.signal.aborted) {
          result?.dispose();
          return;
        }
        loaded = result;
        if (result) setImage(result);
        else onLoadFailed();
      });
    return () => {
      controller.abort();
      loaded?.dispose();
    };
  }, []);

  const add = async () => {
    if (!image || adding) return;
    setAdding(true);
    const target = drawnImageFile(props.source.name, props.source.mimeType);
    const jpeg = target.mimeType === "image/jpeg";
    const added = await attachCopy(async () => {
      const output = new File(Paths.cache, `drawing-${uuidv4()}.${jpeg ? "jpg" : "png"}`);
      await nativeDrawing().paint(
        image.uri,
        output.uri,
        jpeg,
        image.size.width,
        marks.map(({ path, color, width }) => ({ path, color, width })),
      );
      return {
        uri: output.uri,
        ...target,
        dispose: () => {
          if (output.exists) output.delete();
        },
      };
    });
    if (added) props.onAdded();
    else setAdding(false);
  };

  const tools: readonly { id: DrawingTool; icon: AppSymbolName; label: string }[] = [
    { id: "draw", icon: "pencil", label: gt`Draw freehand` },
    { id: "arrow", icon: "arrow.up.right", label: gt`Draw an arrow` },
    { id: "box", icon: "square", label: gt`Draw a box` },
    { id: "circle", icon: "circle", label: gt`Draw a circle` },
    { id: "line", icon: "line.diagonal", label: gt`Draw a line` },
    { id: "erase", icon: "eraser", label: gt`Erase a stroke` },
  ];
  const colorLabels = [gt`Red`, gt`Orange`, gt`Green`, gt`Blue`, gt`White`, gt`Black`];
  const canUndo = history.length > 1 && !adding;
  const canAdd = image !== null && marks.length > 0 && !adding;

  return (
    <Modal
      animationType="none"
      onRequestClose={props.onCancel}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View
        className="flex-1 bg-black"
        style={{
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <View className="min-h-14 flex-row items-center px-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cancel drawing`}
            onPress={props.onCancel}
            className="size-12 items-center justify-center"
          >
            <SymbolView name="xmark" size={20} tintColor="#ffffff" type="monochrome" />
          </Pressable>
          <View className="flex-1" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Undo`}
            accessibilityState={{ disabled: !canUndo }}
            disabled={!canUndo}
            onPress={() => setHistory(history.slice(0, -1))}
            className="size-12 items-center justify-center disabled:opacity-40"
          >
            <SymbolView
              name="arrow.uturn.backward"
              size={22}
              tintColor="#ffffff"
              type="monochrome"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canAdd, busy: adding }}
            disabled={!canAdd}
            onPress={() => void add()}
            className="ml-2 min-h-12 justify-center rounded-full bg-white px-5 active:opacity-80 disabled:opacity-40"
          >
            <Text className="font-t3-semibold text-base text-black">{gt`Add to chat`}</Text>
          </Pressable>
        </View>
        {image ? (
          <DrawingCanvas
            image={image}
            tool={tool}
            color={color}
            marks={marks}
            disabled={adding}
            onMarks={(next) => setHistory([...history, next])}
          />
        ) : (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )}
        <View accessibilityRole="radiogroup" className="flex-row justify-center pt-2">
          {COLORS.map((swatch, index) => (
            <Pressable
              key={swatch}
              accessibilityRole="radio"
              accessibilityLabel={colorLabels[index]}
              accessibilityState={{ checked: color === swatch }}
              onPress={() => {
                setColor(swatch);
                if (tool === "erase") setTool("draw");
              }}
              className="size-12 items-center justify-center"
            >
              <View
                className="size-9 items-center justify-center rounded-full"
                style={{ borderWidth: 2, borderColor: color === swatch ? "#ffffff" : "#00000000" }}
              >
                <View
                  className="size-6 rounded-full border border-white/40"
                  style={{ backgroundColor: swatch }}
                />
              </View>
            </Pressable>
          ))}
        </View>
        <View accessibilityRole="radiogroup" className="flex-row justify-center pb-2">
          {tools.map(({ id, icon, label }) => (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: tool === id }}
              onPress={() => setTool(id)}
              className="size-12 items-center justify-center rounded-full"
              style={{ backgroundColor: tool === id ? "#ffffff" : "#00000000" }}
            >
              <SymbolView
                name={icon}
                size={22}
                tintColor={tool === id ? "#000000" : "#ffffff"}
                type="monochrome"
              />
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}
