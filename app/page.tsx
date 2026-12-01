import type { Metadata } from 'next';
import App from '@/App';

export async function generateMetadata({ searchParams }: {
    searchParams: Promise<{ room?: string | string[] }>;
}): Promise<Metadata> {
    const { room } = await searchParams;
    return room ? { robots: { index: false, follow: false } } : {};
}

export default function Page() {
    return <App />;
}
