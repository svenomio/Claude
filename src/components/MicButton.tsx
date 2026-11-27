interface MicButtonProps {
  isListening: boolean;
  isSupported: boolean;
  onClick: () => void;
  variant?: "round" | "wide";
}

export function MicButton({ isListening, isSupported, onClick, variant = "round" }: MicButtonProps) {
  return <div className={`mic-control${variant === "round" ? " round-control" : ""}`}>
    <button onClick={onClick} disabled={!isSupported} aria-label={isListening ? "Aufnahme stoppen" : "Ausgabe per Sprache erfassen"} className={`mic-button${variant === "wide" ? " wide" : " round"}${isListening ? " listening" : ""}`}>
      {isListening && <span className="mic-pulse"/>}
      <span className="mic-label">{isListening ? "⏹ Aufnahme stoppen" : <><span aria-hidden="true">🎙</span> Ausgabe diktieren</>}</span>
    </button>
    {!isSupported && <p className="mic-help">Spracherkennung nicht verfügbar – nutze „Stattdessen tippen“.</p>}
    {isSupported && isListening && <p className="mic-help">Ich höre zu …</p>}
  </div>;
}
