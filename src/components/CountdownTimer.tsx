import { AlertTriangle, Timer } from 'lucide-react';

interface CountdownTimerProps {
    formattedTime: string;
    isExpired: boolean;
    timeLeft: number | null;
}

export function CountdownTimer({ formattedTime, isExpired, timeLeft }: CountdownTimerProps) {
    const isWarning = timeLeft !== null && timeLeft <= 60 && !isExpired;
    const state = isExpired ? 'expired' : isWarning ? 'warning' : 'active';
    const accessibleLabel = isExpired
        ? 'Room expired'
        : isWarning
            ? `Room closes in ${formattedTime}. Save what you need.`
            : `Room closes in ${formattedTime}`;

    return (
        <div className={`countdown-timer ${state}`} aria-label={accessibleLabel} title={accessibleLabel} role="timer">
            {isExpired ? <AlertTriangle size={15} /> : <Timer size={15} />}
            <span>{isExpired ? 'Expired' : <>{isWarning && <span className="countdown-warning-prefix">Closes in </span>}{formattedTime}</>}</span>
        </div>
    );
}
