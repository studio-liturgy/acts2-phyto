/** "Instrumental", centred over a chord-only slide's preview: it would project
 *  blank, so presenting steps over it (see isInstrumentalSlide). The preview's
 *  box must be positioned. */
export function InstrumentalTag() {
  return (
    <div className="mono pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className="rounded-full bg-black/60 px-2 py-1 text-[10px] uppercase tracking-wider text-white">
        Instrumental
      </span>
    </div>
  );
}
