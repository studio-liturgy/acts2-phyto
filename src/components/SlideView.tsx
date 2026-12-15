import type { Background, LiveState, Slide, SetTemplate } from "@/lib/types";
import { stripChords } from "@/lib/chords";
import { fitOrigin, fitScale, stageSize } from "@/lib/slide-fit";
import { useLibrary } from "@/lib/store";
import { displayLinesForVersions } from "@/lib/versions";
import { shownReference } from "@/lib/verse-ref";
import { renderInline } from "@/lib/inline-format";
import { whenSlideReady, youtubePosterUrl } from "@/lib/media-preload";
import { renderRoleLine } from "@/lib/role-line";
import { startsRoleRun, type Role } from "@/lib/song-roles";

import { scriptOfTranslation, versionLangTag } from "@/lib/bible";
import {
  cjkSerifStack,
  langDef,
  langFontStack,
  langWordBreak,
  serifBaseStack,
  typesetLine,
} from "@/lib/langs";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BackgroundOverride } from "@/lib/background-override";
import type { StoreApi } from "zustand/vanilla";
import type { VideoClock } from "@/lib/video-time";

/**
 * Call and Response on a slide: a gap wherever the reader changes, and the
 * song's alignment. Left: every line left, the People's indented. Split: the
 * Leader's lines left, the People's right. Otherwise centred as usual.
 */
function roleLineStyle(
  slide: Slide | null | undefined,
  meta: { role?: Role | null }[],
  i: number,
): React.CSSProperties {
  if (!slide?.roles) return {};
  const role = meta[i]?.role ?? null;
  // A gap wherever the reader changes, a line with no reader included.
  const changed = i > 0 && (meta[i - 1]?.role ?? null) !== role;
  const align = slide.roleAlign;
  const gap = changed ? { marginTop: "0.6em" } : {};
  if (!role) return align === "left" ? { ...gap, width: "100%", textAlign: "left" } : gap;
  return {
    ...gap,
    ...(align === "left"
      ? { width: "100%", textAlign: "left", paddingLeft: role === "people" ? "1.5em" : 0 }
      : align === "split"
        ? { width: "100%", textAlign: role === "leader" ? "left" : "right" }
        : {}),
  };
}

interface Props {
  slide?: Slide | null;
  /**
   * Scripture: the bible versions to stack on this slide, in order (what the
   * workspace shows: see lib/versions.ts visibleVersions). Undefined, or a
   * slide with no `linesByVersion`, renders the plain way from `lines`.
   */
  versions?: string[];
  /** "stage" = fullscreen output, "preview" = editor preview, "thumb" = small card. */
  variant?: "stage" | "thumb" | "preview";
  className?: string;
  /** Background-size for image slides. Defaults to "contain" so vertical images aren't cropped. */
  imageFit?: "contain" | "cover";
  /** Visual template (font size/family) from the parent set. Its `background`,
   *  when given, is drawn instead of the global one: the dissolve snapshots it
   *  so a change waits for the live slide to be clicked again. */
  template?: SlideLook;
  /** Video playback command from live state. Only acted on by variant="stage". */
  videoCmd?: LiveState["videoCmd"];
  /** Called (stage only) when the current video reaches its end. */
  onVideoEnded?: () => void;
  /** Called (stage only) as the live video plays: its position and length. */
  onVideoTime?: (current: number, duration: number) => void;
  /**
   * Whether this slide is the currently-live one. The dissolve keeps the
   * outgoing slide mounted in a back layer; marking it inactive lets a video
   * reset (stop + rewind to its poster) so returning to it starts fresh.
   * Defaults to true.
   */
  active?: boolean;
  /**
   * Whether video playback is permitted in this document. The output window is
   * a separate tab; browsers block programmatic play() until that document has
   * received a user gesture. The output gates this on a one-time "arm" click.
   * Defaults to true (editor/presenter previews don't play anyway).
   */
  playbackEnabled?: boolean;
}

/** YouTube thumbnail URL for a video id. */
const youtubePoster = youtubePosterUrl;

/**
 * Renders a video slide. On the stage (output) it reacts to `videoCmd` to
 * play/pause; thumb/preview variants show a static poster and never play.
 * YouTube uses the privacy-friendly youtube-nocookie embed.
 */
const YT_ORIGIN = "https://www.youtube-nocookie.com";

/** How far (seconds) a band phone's video may drift from the one with the
 *  sound before it jumps back in step. Under this, nudging it would only make
 *  it stutter. */
const SYNC_SLACK_S = 0.6;

export function VideoLayer({
  slide,
  variant,
  videoCmd,
  onEnded,
  onTime,
  active = true,
  playbackEnabled = true,
  muted = false,
  syncTo,
}: {
  slide: Pick<Slide, "title" | "videoSource" | "videoUrl" | "youtubeId"> & { id?: string };
  /** Silent, with no controls: the band's phones, where the sound belongs to
   *  the leader's phone or the screen. */
  muted?: boolean;
  /** Where the video with the sound is (see useRoomFeed): played along with,
   *  jumping back in step when it drifts. */
  syncTo?: StoreApi<VideoClock | null>;
  variant: "stage" | "thumb" | "preview";
  videoCmd?: LiveState["videoCmd"];
  onEnded?: () => void;
  /** Where the video is (seconds) and its length, for the playbar. */
  onTime?: (current: number, duration: number) => void;
  active?: boolean;
  playbackEnabled?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isStage = variant === "stage";
  const action = videoCmd?.action;
  const playing = isStage && active && (action === "play" || action === "restart");
  // Once playback starts we keep the YouTube iframe mounted so pause/resume
  // doesn't restart the video from the beginning.
  const [ytStarted, setYtStarted] = useState(false);

  // Drive the <video> element from the playback command. When this slide is no
  // longer live, stop and rewind so returning to it shows the poster again.
  useEffect(() => {
    if (!isStage) return;
    const el = videoRef.current;
    if (!el) return;
    if (!active) {
      el.pause();
      el.currentTime = 0;
      return;
    }
    if (!playbackEnabled) return;
    // The playbar: jump first, then carry on playing or paused.
    if (videoCmd?.seekTo !== undefined && action !== "restart") {
      el.currentTime = videoCmd.seekTo;
    }
    if (action === "play") el.play().catch(() => {});
    else if (action === "pause") el.pause();
    else if (action === "stop") {
      el.pause();
      el.currentTime = 0;
    } else if (action === "restart") {
      el.currentTime = 0;
      el.play().catch(() => {});
    }
    // A seek rides on the command's nonce: re-running on `seekTo` alone would
    // jump again on any unrelated change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStage, active, playbackEnabled, action, videoCmd?.nonce]);

  // Where the YouTube player says it is (from its infoDelivery messages).
  const ytAt = useRef<{ current: number; at: number } | null>(null);

  // Band phones: keep in step with the video that has the sound.
  useEffect(() => {
    if (!isStage || !active || !syncTo) return;
    const follow = (c: VideoClock | null) => {
      if (!c || (slide.id && c.slideId !== slide.id)) return;
      const going = action === "play" || action === "restart";
      const target = c.current + (going ? (Date.now() - c.at) / 1000 : 0);
      const el = videoRef.current;
      if (el) {
        if (Math.abs(el.currentTime - target) > SYNC_SLACK_S) el.currentTime = target;
        if (going && el.paused && !el.ended) el.play().catch(() => {});
        return;
      }
      const yt = iframeRef.current?.contentWindow;
      if (!yt) return;
      const here = ytAt.current;
      const now = here ? here.current + (going ? (Date.now() - here.at) / 1000 : 0) : null;
      if (now === null || Math.abs(now - target) > SYNC_SLACK_S) {
        yt.postMessage(
          JSON.stringify({ event: "command", func: "seekTo", args: [target, true] }),
          YT_ORIGIN,
        );
        ytAt.current = { current: target, at: Date.now() };
      }
    };
    follow(syncTo.getState());
    return syncTo.subscribe(follow);
  }, [isStage, active, syncTo, slide.id, action, videoCmd?.nonce]);

  // Mount the YouTube iframe on first play; unmount it (back to the poster)
  // once this slide is no longer the live one so it resets for next time.
  useEffect(() => {
    if (!isStage || slide.videoSource !== "youtube") return;
    if (!active) {
      setYtStarted(false);
      return;
    }
    if (playbackEnabled && (action === "play" || action === "restart")) setYtStarted(true);
  }, [isStage, slide.videoSource, active, playbackEnabled, action, videoCmd?.nonce]);

  // Drive the YouTube iframe via the postMessage API once it has started.
  // The player's JS API is not ready the instant the iframe mounts, so a
  // single command is often dropped — retry play/restart until the player
  // reports it is actually playing (onStateChange info === 1).
  useEffect(() => {
    if (!isStage || slide.videoSource !== "youtube" || !ytStarted || !active) return;
    const send = (func: string, args: unknown[] = []) =>
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "command", func, args }),
        YT_ORIGIN,
      );
    let started = false;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== YT_ORIGIN) return;
      try {
        const d = JSON.parse(ev.data);
        // info 1 = playing, 2 = paused — either means the API is now live.
        if (d?.event === "onStateChange" && (d.info === 1 || d.info === 2)) started = true;
      } catch {
        // non-JSON message — ignore
      }
    };
    window.addEventListener("message", onMsg);
    // `first` carries the one-time seek for a restart. Retries only re-send
    // playVideo — re-seeking on every tick would yank the video back to 0
    // repeatedly until the "playing" signal arrives, glitching the first
    // half-second.
    const dispatch = (first: boolean) => {
      send("addEventListener", ["onStateChange"]);
      if (muted) send("mute");
      if ((action === "restart" || action === "stop") && first) send("seekTo", [0, true]);
      else if (videoCmd?.seekTo !== undefined && first) send("seekTo", [videoCmd.seekTo, true]);
      if (action === "play" || action === "restart") send("playVideo");
      else if (action === "pause" || action === "stop") send("pauseVideo");
    };
    dispatch(true);
    let timer: ReturnType<typeof setInterval> | undefined;
    if (action === "play" || action === "restart") {
      let tries = 0;
      timer = setInterval(() => {
        if (started || ++tries > 25) {
          if (timer) clearInterval(timer);
          return;
        }
        dispatch(false);
      }, 200);
    }
    return () => {
      window.removeEventListener("message", onMsg);
      if (timer) clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStage, slide.videoSource, action, videoCmd?.nonce, ytStarted, active]);

  // The YouTube player's position, for the playbar: "listening" makes it
  // send infoDelivery messages with currentTime (and duration once known).
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  useEffect(() => {
    if (!isStage || slide.videoSource !== "youtube" || !ytStarted || !active) return;
    let duration = 0;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== YT_ORIGIN) return;
      try {
        const d = JSON.parse(ev.data);
        if (d?.event !== "infoDelivery" || !d.info) return;
        if (typeof d.info.duration === "number") duration = d.info.duration;
        if (typeof d.info.currentTime === "number") {
          ytAt.current = { current: d.info.currentTime, at: Date.now() };
          onTimeRef.current?.(d.info.currentTime, duration);
        }
      } catch {
        // non-JSON message from the iframe: ignore
      }
    };
    window.addEventListener("message", onMsg);
    const listen = () =>
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "listening" }),
        YT_ORIGIN,
      );
    listen();
    const t = setTimeout(listen, 1000);
    return () => {
      window.removeEventListener("message", onMsg);
      clearTimeout(t);
    };
  }, [isStage, slide.videoSource, ytStarted, active]);

  // Detect end-of-video from the YouTube iframe (state 0 = ended).
  useEffect(() => {
    if (!isStage || slide.videoSource !== "youtube" || !onEnded || !active) return;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== YT_ORIGIN) return;
      try {
        const d = JSON.parse(ev.data);
        if (d?.event === "onStateChange" && d.info === 0) onEnded();
      } catch {
        // non-JSON message from the iframe — ignore
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [isStage, slide.videoSource, onEnded, active]);

  if (slide.videoSource === "youtube" && slide.youtubeId) {
    const id = slide.youtubeId;
    if (isStage && ytStarted) {
      const src =
        `https://www.youtube-nocookie.com/embed/${id}` +
        `?enablejsapi=1&autoplay=1&rel=0&modestbranding=1&playsinline=1` +
        (muted ? "&mute=1&controls=0&disablekb=1" : "&controls=1");
      return (
        <iframe
          ref={iframeRef}
          className={`absolute inset-0 h-full w-full border-0 ${muted ? "pointer-events-none" : ""}`}
          src={src}
          title={slide.title ?? "Video"}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          onLoad={() =>
            iframeRef.current?.contentWindow?.postMessage(
              JSON.stringify({
                event: "command",
                func: "addEventListener",
                args: ["onStateChange"],
              }),
              YT_ORIGIN,
            )
          }
        />
      );
    }
    // Idle / thumb / preview: poster with a play affordance.
    return (
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: `url(${youtubePoster(id)})` }}
      >
        <PlayGlyph />
      </div>
    );
  }

  // file / url → native <video>
  if (slide.videoUrl) {
    return (
      <>
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full bg-black object-contain"
          src={slide.videoUrl}
          playsInline
          preload="metadata"
          muted={muted}
          controls={isStage && !muted}
          onEnded={isStage ? onEnded : undefined}
          onTimeUpdate={
            isStage && onTime
              ? (e) => onTime(e.currentTarget.currentTime, e.currentTarget.duration || 0)
              : undefined
          }
          onLoadedMetadata={
            isStage && onTime
              ? (e) => onTime(e.currentTarget.currentTime, e.currentTarget.duration || 0)
              : undefined
          }
        />
        {!playing && <PlayGlyph />}
      </>
    );
  }

  return <div className="absolute inset-0 bg-black" />;
}

function PlayGlyph() {
  // Size scales with the container (so a small preview box gets a small glyph)
  // but caps near the original stage size so full-screen output is unchanged.
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className="flex aspect-square w-[15%] min-w-8 max-w-24 items-center justify-center rounded-full bg-black/55 text-white">
        <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="currentColor">
          <path d="M8 5v14l11-7z" />
        </svg>
      </div>
    </div>
  );
}

/** A template plus the background it's drawn on. */
export type SlideLook = SetTemplate & { background?: Background };

/** The Background in effect: the override, else this device's. */
function useBackground(): Background {
  const override = useContext(BackgroundOverride);
  const own = useLibrary((s) => s.background);
  return override ?? own;
}

/** The stage for the screen shape set in the Background card. */
function useStageSize() {
  const aspect = useBackground().aspect;
  return useMemo(() => stageSize(aspect), [aspect]);
}

/**
 * Renders a slide on a fixed canvas (1080 tall, as wide as the screen shape)
 * and uses a CSS transform to scale-to-fit any container. Guarantees
 * identical wrapping/layout across editor preview, presenter preview, and
 * live output.
 */
export function SlideView({
  slide,
  versions,
  variant = "preview",
  className = "",
  imageFit = "contain",
  template,
  videoCmd,
  onVideoEnded,
  onVideoTime,
  active = true,
  playbackEnabled = true,
}: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const stage = useStageSize();
  // Scale, plus the offset that centres the stage. Thumbnails take the stage's
  // own shape so the offset is zero; the output window is whatever shape the
  // screen is, and a mismatched ratio letterboxes rather than hugging a corner.
  const [fitStage, setFitStage] = useState({ scale: 1, x: 0, y: 0 });
  const scale = fitStage.scale;

  // Measured before the first paint, not only from the ResizeObserver: its
  // state update lands a frame later, and a SlideView that mounts fresh (the
  // set editor's thumbnail of the slide being typed in gets a new id, so a new
  // one, on every keystroke) would paint that frame at scale 1, a full-size
  // stage cropped by the thumbnail.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w <= 0 || h <= 0) return;
      const s = Math.min(w / stage.w, h / stage.h);
      setFitStage((prev) => {
        const x = (w - stage.w * s) / 2;
        const y = (h - stage.h * s) / 2;
        return prev.scale === s && prev.x === x && prev.y === y ? prev : { scale: s, x, y };
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage.w, stage.h]);

  // Shrink-to-fit. The stage box is overflow-hidden and text size is a fixed
  // multiple of fontScale, so turning the font size up (or a long verse) would
  // clip off the top and bottom. Measure the content against the space
  // available and scale it down to suit.
  //
  // The measurement is transform-independent (scrollHeight is a layout value),
  // so applying the result cannot change it and there is no feedback loop.
  // Both observers matter: the content one catches text and webfont reflow,
  // the box one catches the container being resized.
  const fitBoxRef = useRef<HTMLDivElement | null>(null);
  const fitContentRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState(1);

  useLayoutEffect(() => {
    const box = fitBoxRef.current;
    const content = fitContentRef.current;
    if (!box || !content) return;
    const measure = () => {
      const style = getComputedStyle(box);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setFit(fitScale(content.scrollHeight, box.clientHeight - padY));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(content);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  // Chords are typed inline in the lyrics as `(G)` so the phone view can show
  // them. Nothing projected ever renders one, and a chord-only line (an
  // instrumental break) strips to nothing and drops out entirely.
  // A Multilanguage song names each line's language (`lineLangs`), so it gets
  // that language's fonts, direction and line breaking.
  // Call and Response lines carry their role the same way (`roles`).
  const lyricMeta = useMemo(() => {
    const lines = slide?.lines ?? [];
    if (slide?.kind !== "lyric") return [];
    return lines
      .map((l, i) => ({ text: stripChords(l), lang: slide.lineLangs?.[i], role: slide.roles?.[i] }))
      .filter((l) => l.text.trim());
  }, [slide?.lines, slide?.kind, slide?.lineLangs, slide?.roles]);
  const displayLines = useMemo(() => {
    const lines = slide?.lines ?? [];
    if (slide?.kind !== "lyric") return lines;
    return lines.map(stripChords).filter((l) => l.trim());
  }, [slide?.lines, slide?.kind]);

  // A scripture that stacks translations shows one verse per version, each
  // with its own (localized) reference, in the workspace's order.
  const versionLines = useMemo(
    () =>
      versions && versions.length > 0 && slide ? displayLinesForVersions(slide, versions) : [],
    [slide, versions],
  );
  const stacked = versionLines.length > 0;
  // The reference a single-version scripture slide shows: the passage's, or
  // this slide's own verses with "Reference per slide" on.
  const reference =
    slide?.kind === "scripture" ? shownReference(slide.reference, slide) : undefined;

  const hasText = !!(displayLines.some((l) => l.trim()) || stacked || slide?.title);

  // The background sits behind every slide; a slide's own image still wins.
  // It covers rather than contains: a backdrop, not the subject.
  const globalBackground = useBackground();
  const back = template?.background ?? globalBackground;
  const bgUrl = slide?.imageUrl ?? back.bgImage;
  const bg = bgUrl
    ? {
        backgroundImage: `url(${bgUrl})`,
        // A per-slide fit (toggled in the editor) wins over the caller default.
        backgroundSize: slide?.imageUrl ? (slide.imageFit ?? imageFit) : "cover",
        backgroundRepeat: "no-repeat" as const,
        backgroundPosition: "center",
      }
    : undefined;
  // A slide's own image keeps its fixed scrim; the backdrop's follows Dim.
  // The global backdrop (no image of the slide's own).
  const backdrop = !slide?.imageUrl && !!bgUrl;
  const scrim = slide?.imageUrl ? 0.4 : Math.min(90, Math.max(0, back.bgDim)) / 100;

  const aspect = variant === "stage" ? "h-full" : "";
  const aspectStyle = variant === "stage" ? undefined : { aspectRatio: `${stage.w} / ${stage.h}` };

  const fontScale = template?.fontScale ?? 1;
  const bgMode = back.bg;
  // Under a backdrop image the surface colour only sets the text colour. A
  // white fill there showed through a translucent card border (and the image's
  // anti-aliased rounded edge) as a white outline, so it's always black.
  const surfaceBg = bgMode === "white" && !backdrop ? "bg-white" : "bg-black";
  const surfaceText = bgMode === "white" ? "text-black" : "text-white";
  const placeholderText = bgMode === "white" ? "text-black/40" : "text-white/40";
  const alignClass =
    template?.align === "left" ? "items-start text-left" : "items-center text-center";
  const refAbove = template?.referencePosition === "above";
  const positionClass = template?.position === "top" ? "justify-start" : "justify-center";
  // Lyrics only: the song template can force all caps without changing what was typed.
  const lyricCase =
    slide?.kind === "lyric" && template?.textCase === "upper" ? ("uppercase" as const) : undefined;

  if (slide?.kind === "video") {
    // The video sits in the stage's box, so a slide shape that differs from
    // the screen letterboxes it the same way as every other slide.
    return (
      <div
        ref={wrapRef}
        className={`relative ${aspect} w-full overflow-hidden bg-black ${className}`}
        style={aspectStyle}
      >
        <div
          className="absolute overflow-hidden"
          style={{
            left: fitStage.x,
            top: fitStage.y,
            width: stage.w * scale,
            height: stage.h * scale,
          }}
        >
          <VideoLayer
            slide={slide}
            variant={variant}
            videoCmd={videoCmd}
            onEnded={onVideoEnded}
            onTime={active ? onVideoTime : undefined}
            active={active}
            playbackEnabled={playbackEnabled}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      className={`relative ${aspect} w-full overflow-hidden ${surfaceBg} ${surfaceText} ${className}`}
      style={backdrop ? { ...aspectStyle, ...bg } : aspectStyle}
    >
      {/* The backdrop covers the whole box, not the scaled stage: on the
          stage, rounding left a hairline of the surface colour (white with
          black text) showing round the edge. */}
      {backdrop && hasText && scrim > 0 ? (
        <div className="absolute inset-0" style={{ backgroundColor: `rgb(0 0 0 / ${scrim})` }} />
      ) : null}
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width: stage.w,
          height: stage.h,
          transform: `translate(${fitStage.x}px, ${fitStage.y}px) scale(${scale})`,
          fontFamily: template?.fontFamily && serifBaseStack(template.fontFamily),
          ...(backdrop ? {} : bg),
        }}
      >
        {!backdrop && bgUrl && hasText && scrim > 0 ? (
          <div className="absolute inset-0" style={{ backgroundColor: `rgb(0 0 0 / ${scrim})` }} />
        ) : null}
        <div
          ref={fitBoxRef}
          className={`relative flex h-full w-full flex-col px-24 py-20 ${positionClass} ${alignClass}`}
        >
          <div
            ref={fitContentRef}
            className={`flex w-full flex-col ${alignClass}`}
            style={
              fit < 1
                ? { transform: `scale(${fit})`, transformOrigin: fitOrigin(template?.position) }
                : undefined
            }
          >
            {slide?.kind === "point" ? (
              <PointBody slide={slide} fontScale={fontScale} />
            ) : (
              <>
                {slide?.title && (
                  <div
                    className="mb-10 font-semibold leading-tight"
                    style={{ fontSize: `${4.5 * fontScale}rem` }}
                  >
                    {renderInline(slide.title)}
                  </div>
                )}
                {reference && refAbove && !stacked && (
                  <div className="mb-12 opacity-80" style={{ fontSize: `${1.875 * fontScale}rem` }}>
                    {reference}
                  </div>
                )}
                {stacked
                  ? // Each version shows its own verse with its own (localized)
                    // reference, so the stack reads verse / ref / verse / ref.
                    versionLines.map((l) => {
                      const vLang = scriptOfTranslation(l.version);
                      return (
                        <div key={l.key} className="mb-10 last:mb-0">
                          {refAbove && l.reference && (
                            <div
                              className="mb-3 opacity-80"
                              style={{ fontSize: `${1.875 * fontScale}rem` }}
                            >
                              {l.reference}
                            </div>
                          )}
                          <div
                            className="font-medium leading-snug"
                            // A language phyto has no entry for still tells
                            // the browser its tag, so it picks fitting fonts.
                            lang={vLang ?? versionLangTag(l.version)}
                            style={{
                              fontSize: `${3.75 * fontScale}rem`,
                              whiteSpace: "pre-line",
                              wordBreak: vLang ? langWordBreak(vLang) : undefined,
                              // Never open a line with 。」etc. (kinsoku).
                              lineBreak: "strict",
                              fontFamily: vLang
                                ? langFontStack(vLang, template?.fontFamily)
                                : template?.fontFamily &&
                                  cjkSerifStack(
                                    template.fontFamily,
                                    l.text,
                                    versionLangTag(l.version),
                                  ),
                            }}
                          >
                            {renderInline(vLang ? typesetLine(vLang, l.text) : l.text)}
                          </div>
                          {!refAbove && l.reference && (
                            <div
                              className="mt-3 opacity-80"
                              style={{ fontSize: `${1.875 * fontScale}rem` }}
                            >
                              {l.reference}
                            </div>
                          )}
                        </div>
                      );
                    })
                  : displayLines.map((l, i) => {
                      const lang = lyricMeta[i]?.lang;
                      return (
                        <div
                          key={i}
                          className="font-medium leading-snug"
                          lang={lang}
                          dir={lang ? langDef(lang).dir : undefined}
                          // A verse kept with its line breaks arrives as one
                          // line holding newlines; honour them.
                          style={{
                            fontSize: `${3.75 * fontScale}rem`,
                            textTransform: lyricCase,
                            whiteSpace: "pre-line",
                            ...roleLineStyle(slide, lyricMeta, i),
                            ...(lang
                              ? {
                                  wordBreak: langWordBreak(lang),
                                  lineBreak: "strict" as const,
                                  fontFamily: langFontStack(lang, template?.fontFamily),
                                }
                              : // Untagged Japanese keeps its own serif.
                                {
                                  fontFamily:
                                    template?.fontFamily && cjkSerifStack(template.fontFamily, l),
                                }),
                          }}
                        >
                          {slide?.kind === "lyric"
                            ? renderRoleLine(
                                lang ? typesetLine(lang, l) : l,
                                lyricMeta[i]?.role,
                                !!slide.roleMarks &&
                                  startsRoleRun(
                                    lyricMeta.map((m) => m.role),
                                    i,
                                  ),
                              )
                            : renderInline(l)}
                        </div>
                      );
                    })}
                {reference && !refAbove && !stacked && (
                  <div className="mt-12 opacity-80" style={{ fontSize: `${1.875 * fontScale}rem` }}>
                    {reference}
                  </div>
                )}
                {!slide && <div className={`text-3xl ${placeholderText}`}>No slide selected</div>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Cross-dissolves between slides using two persistent layers. The "front"
 * layer is always visible; on a slide change we paint the new slide into the
 * back layer and swap which is on top, animating the opacity over `durationMs`.
 */
export function DissolveSlide({
  slide,
  versions,
  variant = "stage",
  durationMs = 0,
  className = "",
  imageFit,
  template: baseTemplate,
  videoCmd,
  onVideoEnded,
  onVideoTime,
  playbackEnabled = true,
  refreshKey,
}: Props & {
  durationMs?: number;
  /** Changes when the live slide is clicked again: the visible layer takes
   *  the current template in place (a template edit otherwise waits for the
   *  next slide). */
  refreshKey?: number;
}) {
  // The background travels with the template, so a Background change reaches
  // the live slide the same way a template edit does: on the next slide, or
  // when the live one is clicked again.
  const background = useBackground();
  const template = useMemo<SlideLook>(
    () => ({ ...baseTemplate, background }),
    [baseTemplate, background],
  );
  const [a, setA] = useState<Slide | null | undefined>(slide);
  const [b, setB] = useState<Slide | null | undefined>(null);
  const [templateA, setTemplateA] = useState<Props["template"]>(template);
  const [templateB, setTemplateB] = useState<Props["template"]>(undefined);
  const [front, setFront] = useState<"a" | "b">("a");
  const frontRef = useRef<"a" | "b">("a");
  // The layer holding the current slide: the front one, or the one fading in.
  const current = useRef<"a" | "b">("a");
  const lastKey = useRef<string>(slide?.id ?? "none");
  const lastSig = useRef<string>(slide ? JSON.stringify(slide) : "none");
  const templateRef = useRef(template);
  templateRef.current = template;
  // The template the current slide is drawn with.
  const shownTemplate = useRef(template);
  const durationRef = useRef(durationMs);
  durationRef.current = durationMs;
  // Cancels a dissolve that hasn't swapped yet. Only a newer dissolve (or
  // unmounting) cancels it: a re-render handing over the same slide as a new
  // object must not, or the swap never happens and the preview stays on the
  // old layer (after a reload: "No slide selected" with a slide live).
  const cancelPending = useRef<() => void>(() => {});
  useEffect(() => () => cancelPending.current(), []);

  const put = (layer: "a" | "b", s: Slide | null | undefined, t: Props["template"]) => {
    if (layer === "a") {
      setA(s);
      setTemplateA(t);
    } else {
      setB(s);
      setTemplateB(t);
    }
  };

  // Show `s` with the current template, dissolving from what's on screen.
  const stage = (s: Slide | null | undefined) => {
    const t = templateRef.current;
    shownTemplate.current = t;
    cancelPending.current();
    cancelPending.current = () => {};
    // Its picture decoded first (lib/media-preload.ts; usually already done
    // ahead of time), so the slide never paints in while it's on screen. A
    // missing picture holds it 1.5 s at most.
    const waiting = whenSlideReady(s, t?.background);
    if (waiting) {
      let cancelled = false;
      cancelPending.current = () => {
        cancelled = true;
      };
      void waiting.then(() => {
        if (!cancelled) show(s, t);
      });
      return;
    }
    show(s, t);
  };

  const show = (s: Slide | null | undefined, t: Props["template"]) => {
    // A dissolve is only worth staging for when there are frames to draw it
    // with. A hidden tab gets no animation frames at all, and Chrome throttles
    // then freezes one that has been backgrounded for a few minutes — which is
    // exactly the state a cast /output window sits in. The staged swap below
    // used to be the only path: the incoming slide was painted into the back
    // layer and the layers were swapped from inside a nested rAF that never
    // ran, so the output held the previous slide until someone focused the
    // window and the queued frames finally flushed. Cutting straight to the new
    // slide is the right trade there — an instant change beats a dissolve the
    // audience is watching arrive thirty seconds late.
    const staged = durationRef.current > 0 && typeof document !== "undefined" && !document.hidden;

    if (!staged) {
      current.current = frontRef.current;
      put(frontRef.current, s, t);
      return;
    }

    const next = frontRef.current === "a" ? "b" : "a";
    current.current = next;
    put(next, s, t);

    // Two frames so the incoming layer is committed at opacity 0 before the
    // outgoing one starts fading off it. The timer is a backstop for the case
    // the visibility check above can't see: a tab that is nominally visible but
    // whose frames have been throttled to a crawl. Whichever fires first wins,
    // so a healthy tab still gets the frame-accurate version.
    let swapped = false;
    const swap = () => {
      if (swapped) return;
      swapped = true;
      frontRef.current = next;
      setFront(next);
    };
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(swap);
    });
    const fallback = setTimeout(swap, 200);
    cancelPending.current = () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
      clearTimeout(fallback);
    };
  };

  useEffect(() => {
    const key = slide?.id ?? "none";
    const sig = slide ? JSON.stringify(slide) : "none";
    if (key === lastKey.current) {
      // Same slide id, but its content may have changed (a live fast-edit of
      // the live slide). Refresh it in place (no dissolve), but only when the
      // content actually changed, so an unrelated store write handing us a
      // new-but-identical object doesn't re-render or restart a playing video.
      if (sig !== lastSig.current) {
        lastSig.current = sig;
        shownTemplate.current = templateRef.current;
        put(current.current, slide, templateRef.current);
      }
      return;
    }
    lastKey.current = key;
    lastSig.current = sig;
    stage(slide);
    // stage/put only touch refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide]);

  // The live slide clicked again: dissolve to the current template, if it
  // changed since the slide was drawn.
  const lastRefresh = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === lastRefresh.current) return;
    lastRefresh.current = refreshKey;
    if (JSON.stringify(templateRef.current) === JSON.stringify(shownTemplate.current)) return;
    stage(slide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // Outgoing layer fades out on top (zIndex 2); incoming layer snaps to full
  // opacity below (zIndex 1). Total opacity is always 1 — no dip-to-black on
  // light backgrounds, and the transition is symmetric for both directions.
  const layerStyle = (isFront: boolean): React.CSSProperties =>
    isFront
      ? { opacity: 1, zIndex: 1 }
      : {
          opacity: 0,
          zIndex: 2,
          transition: durationMs > 0 ? `opacity ${durationMs}ms ease-in-out` : undefined,
        };

  const stageShape = useStageSize();
  return (
    <div
      className={`relative isolate ${variant === "stage" ? "h-full" : ""} w-full ${className}`}
      style={variant === "stage" ? undefined : { aspectRatio: `${stageShape.w} / ${stageShape.h}` }}
    >
      <div className="absolute inset-0" style={layerStyle(front === "a")}>
        <SlideView
          slide={a}
          versions={versions}
          variant={variant}
          imageFit={imageFit}
          template={templateA}
          videoCmd={videoCmd}
          onVideoEnded={onVideoEnded}
          onVideoTime={onVideoTime}
          active={front === "a"}
          playbackEnabled={playbackEnabled}
          className="h-full w-full"
        />
      </div>
      <div className="absolute inset-0" style={layerStyle(front === "b")}>
        <SlideView
          slide={b}
          versions={versions}
          variant={variant}
          imageFit={imageFit}
          template={templateB}
          videoCmd={videoCmd}
          onVideoEnded={onVideoEnded}
          onVideoTime={onVideoTime}
          active={front === "b"}
          playbackEnabled={playbackEnabled}
          className="h-full w-full"
        />
      </div>
    </div>
  );
}

/**
 * A "point" in a message set — a quote, a bulleted list, or a single statement.
 * Each has its own fixed preset layout, all sharing the slide's background,
 * colour and font scale so they sit alongside scripture in the same message.
 */
function PointBody({ slide, fontScale }: { slide: Slide; fontScale: number }) {
  const type = slide.pointType ?? "statement";
  const lines = (slide.lines ?? []).filter((l) => l.trim());

  if (type === "quote") {
    return (
      <>
        <div
          className="font-semibold leading-tight"
          style={{ fontSize: `${4 * fontScale}rem`, whiteSpace: "pre-line" }}
        >
          “{renderInline(lines.join("\n"))}”
        </div>
        {slide.attribution?.trim() && (
          <div className="mt-12 opacity-70" style={{ fontSize: `${2 * fontScale}rem` }}>
            — {renderInline(slide.attribution.trim())}
          </div>
        )}
      </>
    );
  }

  if (type === "bullets") {
    return (
      <>
        {slide.title?.trim() && (
          <div
            className="mb-12 font-semibold leading-tight"
            style={{ fontSize: `${3.5 * fontScale}rem` }}
          >
            {renderInline(slide.title)}
          </div>
        )}
        <ul className="flex flex-col gap-8 text-left">
          {lines.map((l, i) => (
            <li
              key={i}
              className="flex items-start gap-6 leading-snug"
              style={{ fontSize: `${3 * fontScale}rem` }}
            >
              <span className="opacity-50">
                {slide.listStyle === "numbers" ? `${i + 1}.` : "\u2022"}
              </span>
              <span>{renderInline(l)}</span>
            </li>
          ))}
        </ul>
      </>
    );
  }

  // statement
  return (
    <div
      className="font-bold leading-tight"
      style={{ fontSize: `${5 * fontScale}rem`, whiteSpace: "pre-line" }}
    >
      {renderInline(lines.join("\n"))}
    </div>
  );
}
