import { AlertTriangle, Timer } from 'lucide-react';

interface CountdownTimerProps {
    formattedTime: string;
    isExpired: boolean;
    timeLeft: number | null;
}

export function CountdownTimer({ formattedTime, isExpired, timeLeft }: CountdownTimerProps) {
    const isWarning = timeLeft !== null && timeLeft <= 60 && !isExpired;
    const state = isExpired ? 'expired' : isWarning ? 'warning' : 'active';

    return (
        <div className={`countdown-timer ${state}`} aria-label={isExpired ? 'Room expired' : `Room closes in ${formattedTime}`}>
            {isExpired ? <AlertTriangle size={15} /> : <Timer size={15} />}
            <span>{isExpired ? 'Expired' : formattedTime}</span>
        </div>
    );
}
