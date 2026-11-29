import type { Metadata } from 'next';
import ChatRoute from '@/components/pages/ChatRoute';

export const metadata: Metadata = {
    title: 'Phantom Chat — private room',
    description: 'A focused, private, three-column chat workspace.',
};

export default function ChatPage() {
    return <ChatRoute />;
}
