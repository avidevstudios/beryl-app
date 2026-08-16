export function TypingIndicator() {
  return (
    <div className="flex items-center gap-1 px-3 py-2" aria-live="polite" aria-label="Typing">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-2 w-2 animate-pulse-dot rounded-full bg-text-muted"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </div>
  );
}
