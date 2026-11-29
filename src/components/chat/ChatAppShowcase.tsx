'use client';

import { useState } from 'react';
import {
    ChevronRight,
    FileText,
    Hash,
    Image as ImageIcon,
    Link2,
    MessageCircle,
    Paperclip,
    Phone,
    Pin,
    Search,
    Send,
    Settings,
    Smile,
    Users,
    Video,
} from 'lucide-react';

interface ChatAppShowcaseProps {
    preview?: boolean;
}

const rooms = [
    { name: 'ICC chat', preview: 'Anyone free to plan the weekend?', time: '10:46', active: true },
    { name: 'road trip', preview: 'Jordan shared the route', time: 'Tue' },
    { name: 'design team', preview: 'The new spacing looks right', time: 'Mon' },
];

const directMessages = [
    { name: 'Maya Chen', preview: 'See you in the room', time: '10:42', unread: true, tone: 'avatar-secondary' },
    { name: 'Richard Wilson', preview: 'Perfect — sending it now', time: 'Tue', tone: 'avatar-success' },
];

const members = [
    { name: 'Richard Wilson', role: 'Admin', tone: 'avatar-danger', admin: true },
    { name: 'Maya Chen', role: 'Online', tone: 'avatar-secondary' },
    { name: 'Alex Morgan', role: 'Online', tone: 'avatar-neutral' },
    { name: 'Jordan Lee', role: 'Online', tone: 'avatar-success' },
];

const previewMessages = [
    {
        name: 'Maya Chen',
        time: '10:42 AM',
        message: 'Anyone free to plan the weekend?',
        tone: 'avatar-secondary',
    },
    {
        name: 'Richard Wilson',
        time: '10:44 AM',
        message: 'Yes — I’ll share a few ideas after lunch.',
        tone: 'avatar-danger',
    },
    {
        name: 'Alex Morgan',
        time: '10:46 AM',
        message: 'Perfect. I’ll bring the map.',
        tone: 'avatar-neutral',
    },
];

const thumbnails = [
    { label: 'Route', icon: ImageIcon },
    { label: 'Notes', icon: FileText },
    { label: 'Invite', icon: Link2 },
    { label: 'Map', icon: ImageIcon },
    { label: 'Plan', icon: FileText },
    { label: 'Photos', icon: ImageIcon },
];

export function ChatAppShowcase({ preview = false }: ChatAppShowcaseProps) {
    const [mobileTab, setMobileTab] = useState<'rooms' | 'chat' | 'members'>('chat');

    return (
        <div className={`chat-shell showcase-shell${preview ? ' is-preview' : ''} mobile-tab-${mobileTab}`}>
            <aside className="chat-sidebar" aria-label="Rooms and direct messages">
                <div className="workspace-switch">
                    <span className="brand-s" aria-hidden="true">S</span>
                    <span>phantom.</span>
                    <span className="workspace-chevron" aria-hidden="true">⌄</span>
                </div>

                <label className="room-search">
                    <Search size={16} aria-hidden="true" />
                    <input placeholder="Search" aria-label="Search rooms" />
                </label>

                <div className="sidebar-section">
                    <div className="sidebar-label">Rooms</div>
                    {rooms.map(room => (
                        <div className={`channel-row${room.active ? ' active' : ''}`} key={room.name}>
                            <Hash size={18} aria-hidden="true" />
                            <span className="channel-copy">
                                <strong>{room.name}</strong>
                                <small>{room.preview}</small>
                            </span>
                            <time>{room.time}</time>
                            {room.active && <i className="unread-dot" aria-label="Unread activity" />}
                        </div>
                    ))}

                    <div className="sidebar-label dm-label">Direct messages</div>
                    {directMessages.map(person => (
                        <div className="channel-row" key={person.name}>
                            <span className={`mini-avatar ${person.tone}`}>{person.name.slice(0, 1)}</span>
                            <span className="channel-copy">
                                <strong>{person.name}</strong>
                                <small>{person.preview}</small>
                            </span>
                            <time>{person.time}</time>
                            {person.unread && <i className="unread-dot" aria-label="Unread message" />}
                        </div>
                    ))}
                </div>

                <div className="sidebar-bottom">
                    <div className="user-card">
                        <div className="user-avatar">A</div>
                        <div className="user-meta">
                            <strong>Alex Morgan</strong>
                            <span>Available</span>
                        </div>
                        <button type="button" title="Settings" className="icon-button" aria-label="Open settings">
                            <Settings size={17} />
                        </button>
                    </div>
                </div>
            </aside>

            <main className="chat-main">
                <header className="chat-topbar">
                    <div className="chat-title">
                        <Hash size={20} aria-hidden="true" />
                        <strong>ICC chat</strong>
                        <span className="topbar-divider" />
                        <Users size={15} aria-hidden="true" />
                        <span>12 members</span>
                    </div>
                    <div className="chat-actions">
                        <button type="button" title="Start voice call" className="icon-button header-action" aria-label="Start voice call">
                            <Phone size={17} />
                        </button>
                        <button type="button" title="Start video call" className="icon-button header-action" aria-label="Start video call">
                            <Video size={17} />
                        </button>
                        <button type="button" title="Pinned messages" className="icon-button header-action" aria-label="View pinned messages">
                            <Pin size={17} />
                        </button>
                    </div>
                </header>

                <section className="message-scroll" aria-label="Messages">
                    <div className="date-divider"><span>9 Sep 2024</span></div>
                    <div className="system-message">Richard Wilson added You</div>

                    <div className="showcase-messages">
                        {previewMessages.map(item => (
                            <article className="chat-message" key={item.name}>
                                <div className={`message-avatar ${item.tone}`}>{item.name.slice(0, 1)}</div>
                                <div className="message-content">
                                    <div className="message-heading">
                                        <strong>{item.name}</strong>
                                        <time>{item.time}</time>
                                    </div>
                                    <p>{item.message}</p>
                                </div>
                                <div className="message-hover-actions" aria-label="Message actions">
                                    <button type="button" title="React to message" aria-label={`React to ${item.name}'s message`}>
                                        <Smile size={16} />
                                    </button>
                                    <button type="button" title="Reply to message" aria-label={`Reply to ${item.name}'s message`}>
                                        <MessageCircle size={16} />
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>

                    <div className="call-banner">
                        <div className="call-icon"><Video size={18} /></div>
                        <div>
                            <strong>Weekend planning</strong>
                            <span>Video call · 3 participants</span>
                        </div>
                        <button type="button">JOIN</button>
                    </div>

                    <div className="typing-row" role="status" aria-label="Maya is typing">
                        <span>Maya is typing</span>
                        <i /><i /><i />
                    </div>
                </section>

                <footer className="composer-area">
                    <div className="message-composer">
                        <input placeholder="Write a message..." aria-label="Write a message" readOnly />
                        <div className="composer-buttons">
                            <button type="button" className="icon-button" title="Attach a file" aria-label="Attach a file">
                                <Paperclip size={17} />
                            </button>
                            <button type="button" className="icon-button" title="Add emoji" aria-label="Add emoji">
                                <Smile size={17} />
                            </button>
                            <button type="button" className="composer-send" title="Send message" aria-label="Send message">
                                <Send size={17} />
                            </button>
                        </div>
                    </div>
                </footer>
            </main>

            <aside className="details-sidebar" aria-label="Room details">
                <section className="details-card members-card">
                    <h2>Members <span>12</span></h2>
                    <div className="member-group">Administrators</div>
                    {members.filter(member => member.admin).map(member => (
                        <div className="member-row" key={member.name}>
                            <i className={`mini-avatar ${member.tone}`}>{member.name.slice(0, 1)}</i>
                            <span>{member.name}</span>
                            <b>Admin</b>
                        </div>
                    ))}
                    <div className="member-group">Online — 3</div>
                    {members.filter(member => !member.admin).map(member => (
                        <div className="member-row" key={member.name}>
                            <i className={`mini-avatar ${member.tone}`}>{member.name.slice(0, 1)}</i>
                            <span>{member.name}</span>
                            <i className="online-dot" />
                        </div>
                    ))}
                </section>

                <section className="details-card files-card">
                    <div className="files-heading">
                        <h2>Shared files</h2>
                        <span>370 items</span>
                    </div>
                    <div className="file-thumbnails" aria-label="Recent shared photos">
                        {thumbnails.map(thumbnail => {
                            const Icon = thumbnail.icon;
                            return (
                                <button type="button" className="file-thumb" key={thumbnail.label} aria-label={`Open ${thumbnail.label}`}>
                                    <Icon size={15} />
                                    <span>{thumbnail.label}</span>
                                </button>
                            );
                        })}
                    </div>
                    <div className="file-summary">
                        <button type="button"><ImageIcon size={17} /><span>Photos</span><strong>115</strong><ChevronRight size={16} /></button>
                        <button type="button"><FileText size={17} /><span>Files</span><strong>208</strong><ChevronRight size={16} /></button>
                        <button type="button"><Link2 size={17} /><span>Shared links</span><strong>47</strong><ChevronRight size={16} /></button>
                    </div>
                </section>
            </aside>

            <nav className="mobile-chat-tabs" aria-label="Chat sections">
                <button type="button" className={mobileTab === 'rooms' ? 'selected' : ''} onClick={() => setMobileTab('rooms')}>
                    <Hash size={16} /> Rooms
                </button>
                <button type="button" className={mobileTab === 'chat' ? 'selected' : ''} onClick={() => setMobileTab('chat')}>
                    <MessageCircle size={16} /> Chat
                </button>
                <button type="button" className={mobileTab === 'members' ? 'selected' : ''} onClick={() => setMobileTab('members')}>
                    <Users size={16} /> Members
                </button>
            </nav>
        </div>
    );
}
