import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import SafeHtml from '../common/SafeHtml';
import { List, Avatar, Button, message, Tabs, Tag, Empty, Mentions } from 'antd';
import { UserOutlined, MessageOutlined, EyeInvisibleOutlined, EyeOutlined, TeamOutlined, CustomerServiceOutlined, SendOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';

// Note: quill-mention temporarily disabled due to react-quill conflict
// TODO: Consider using @yaireo/tagify or custom implementation later

import api from '../../utils/api';
import useMobile from '../../hooks/useMobile';
import usePermission from '../../hooks/usePermission';
import {
    isPrivateFileUrl,
    normalizeSignedUrlsForStorage,
    resolveFileHref,
} from '../../utils/privateFile';
import './SalesComments.css';

const PRIVATE_IMG_SRC_RE = /(<img\b[^>]*?\bsrc=["'])([^"']+)(["'])/gi;

async function resolveHtmlPrivateImages(html: string): Promise<string> {
    if (!html) return html;
    const targets = new Set<string>();
    html.replace(PRIVATE_IMG_SRC_RE, (_m, _pre, src) => {
        if (isPrivateFileUrl(src)) targets.add(src);
        return _m;
    });
    if (targets.size === 0) return html;

    const resolved = new Map<string, string>();
    await Promise.all(
        [...targets].map(async (src) => {
            try {
                const href = await resolveFileHref(src);
                if (href) resolved.set(src, href);
            } catch {
                // Keep empty placeholder below on error
            }
        }),
    );

    return html.replace(PRIVATE_IMG_SRC_RE, (full, pre, src, post) => {
        if (!isPrivateFileUrl(src)) return full;
        const href = resolved.get(src);
        return href ? `${pre}${href}${post}` : `${pre}${post}`;
    });
}

function stripUnresolvedPrivateImgSrc(html: string): string {
    if (!html) return html;
    return html.replace(PRIVATE_IMG_SRC_RE, (full, pre, src, post) =>
        isPrivateFileUrl(src) ? `${pre}${post}` : full,
    );
}

const CommentSafeHtml: React.FC<{ className?: string; html: string }> = ({ className, html }) => {
    const [displayHtml, setDisplayHtml] = useState<string>(() => stripUnresolvedPrivateImgSrc(html));

    useEffect(() => {
        let cancelled = false;
        setDisplayHtml(stripUnresolvedPrivateImgSrc(html));
        void resolveHtmlPrivateImages(html).then((resolved) => {
            if (!cancelled) setDisplayHtml(resolved);
        });
        return () => {
            cancelled = true;
        };
    }, [html]);

    return <SafeHtml className={className} html={displayHtml} />;
};

interface User {
    id: number;
    full_name: string;
    avatar_url?: string;
}

interface Comment {
    id: number;
    sender_type: 'STAFF' | 'CUSTOMER';
    sender_name: string;
    content: string;
    is_visible: boolean;
    comment_type: 'CUSTOMER' | 'INTERNAL';
    mentioned_user_ids?: string;
    created_at: string;
    deleted_at?: string;
    created_by_user_id?: number;
    edited_at?: string;
}

interface SalesCommentsProps {
    orderId: number;
    defaultTab?: string;  // 'CUSTOMER' | 'INTERNAL' from notification deep link
    highlightCommentId?: string;  // e.g., 'comment-123' to scroll and highlight
}

const SalesComments: React.FC<SalesCommentsProps> = ({ orderId, defaultTab, highlightCommentId }) => {
    const [comments, setComments] = useState<Comment[]>([]);
    const [text, setText] = useState('');
    const { canCreate, canUpdate } = usePermission('SALES');
    const [editingId, setEditingId] = useState<number | null>(null);
    const [activeTab, setActiveTab] = useState<'CUSTOMER' | 'INTERNAL'>(
        (defaultTab === 'INTERNAL' ? 'INTERNAL' : 'CUSTOMER')
    );
    const [users, setUsers] = useState<User[]>([]);
    const [mentionedUserIds, setMentionedUserIds] = useState<Set<string>>(new Set());
    const [mentionInputValue, setMentionInputValue] = useState('');
    const isMobile = useMobile();
    const quillRef = useRef<ReactQuill>(null);

    // Scroll to highlighted comment when loaded
    useEffect(() => {
        if (highlightCommentId && comments.length > 0) {
            // Extract comment ID from format "comment-123"
            const commentId = highlightCommentId.replace('comment-', '');
            const element = document.getElementById(`comment-${commentId}`);
            if (element) {
                element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                // Add highlight effect
                element.style.transition = 'background-color 0.3s';
                element.style.backgroundColor = '#e6f7ff';
                setTimeout(() => {
                    element.style.backgroundColor = '';
                }, 3000);
            }
        }
    }, [highlightCommentId, comments]);

    // Get current user from localStorage
    const getCurrentUser = (): { id: number; full_name: string } | null => {
        try {
            const userStr = localStorage.getItem('user');
            if (userStr) return JSON.parse(userStr);
        } catch (e) {
            console.error('Failed to parse user from localStorage');
        }
        return null;
    };
    const currentUser = getCurrentUser();

    // Fetch comments
    const fetchComments = async () => {
        try {
            const res = await api.get(`/sales/${orderId}/comments`);
            setComments(res.data);
        } catch (e) {
            console.error('Failed to fetch comments:', e);
        }
    };

    // Fetch users for mentions
    const fetchUsers = async () => {
        try {
            const res = await api.get('/lookups/users');
            setUsers(res.data);
        } catch (e) {
            console.error('Failed to fetch users for mentions:', e);
        }
    };

    useEffect(() => {
        if (orderId) {
            fetchComments();
            fetchUsers();
        }
    }, [orderId]);

    // Filter comments by tab
    const filteredComments = comments.filter(c =>
        c.comment_type === activeTab || (!c.comment_type && activeTab === 'CUSTOMER')
    );

    // Extract mentioned user IDs from Quill content
    const extractMentionedUserIds = useCallback((html: string): string[] => {
        const ids: string[] = [];
        // Match data-id attributes in mention spans
        const regex = /data-id="(\d+)"/g;
        let match;
        while ((match = regex.exec(html)) !== null) {
            ids.push(match[1]);
        }
        return [...new Set(ids)];
    }, []);

    // Send/Update comment
    const send = async () => {
        if (!(editingId ? canUpdate : canCreate)) return;
        // Strip HTML tags to check if empty
        const stripped = text.replace(/<[^>]*>?/gm, '').trim();
        if (!stripped) return;

        // Extract mentioned users from content
        const mentionIds = extractMentionedUserIds(text);

        const payloadContent = normalizeSignedUrlsForStorage(text);

        try {
            if (editingId) {
                await api.put(`/sales/comment/${editingId}`, { content: payloadContent });
                message.success('Cập nhật tin nhắn thành công');
                setEditingId(null);
            } else {
                // Combine mentionIds from content + manually selected
                const allMentionIds = [...new Set([...mentionIds, ...mentionedUserIds])];

                await api.post(`/sales/${orderId}/comment`, {
                    content: payloadContent,
                    sender: 'STAFF',
                    name: currentUser?.full_name || 'Nhân viên',
                    comment_type: activeTab,
                    mentioned_user_ids: allMentionIds.join(',')
                });

                if (mentionIds.length > 0) {
                    message.success(`Đã gửi và thông báo cho ${mentionIds.length} người`);
                }
            }
            setText('');
            setMentionedUserIds(new Set());
            fetchComments();
        } catch (e) {
            message.error('Gửi tin nhắn thất bại');
        }
    };

    // Toggle visibility
    const toggle = async (id: number) => {
        if (!canUpdate) return;
        await api.post(`/sales/comment/${id}/toggle`);
        fetchComments();
    };

    // Edit comment
    const handleEdit = (item: Comment) => {
        setEditingId(item.id);
        setText(stripUnresolvedPrivateImgSrc(item.content));
        void resolveHtmlPrivateImages(item.content).then((resolved) => {
            setText(resolved);
        });
    };

    // Cancel edit
    const cancelEdit = () => {
        setText('');
        setEditingId(null);
    };

    // --- IMAGE COMPRESSION UTILITY ---
    const compressImage = async (file: File, maxWidth = 1200, quality = 0.7): Promise<File> => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let { width, height } = img;

                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }

                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        reject(new Error('Failed to get canvas context'));
                        return;
                    }
                    ctx.drawImage(img, 0, 0, width, height);

                    canvas.toBlob((blob) => {
                        if (!blob) {
                            reject(new Error('Failed to compress image'));
                            return;
                        }
                        const compressedFile = new File([blob], file.name || 'pasted-image.jpg', { type: 'image/jpeg' });
                        console.log(`Image compressed: ${(file.size / 1024).toFixed(1)}KB → ${(compressedFile.size / 1024).toFixed(1)}KB`);
                        resolve(compressedFile);
                    }, 'image/jpeg', quality);
                };
                img.onerror = () => reject(new Error('Failed to load image'));
                img.src = e.target?.result as string;
            };
            reader.onerror = () => reject(new Error('Failed to read file'));
            reader.readAsDataURL(file);
        });
    };

    // --- UPLOAD IMAGE ---
    const uploadImage = async (file: File): Promise<string | null> => {
        try {
            message.loading({ content: 'Đang nén và upload ảnh...', key: 'upload' });
            const compressed = await compressImage(file);
            const formData = new FormData();
            formData.append('file', compressed);
            formData.append('source', 'erp');
            formData.append('module', 'SALES');

            const res = await api.post(`/upload/image`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            message.success({ content: 'Upload ảnh thành công!', key: 'upload', duration: 2 });
            return res.data.url;
        } catch (e) {
            message.error({ content: 'Upload ảnh thất bại', key: 'upload' });
            return null;
        }
    };

    // --- PASTE EVENT HANDLER (only captures paste inside editor, not document-wide) ---
    const handleEditorPaste = async (e: React.ClipboardEvent) => {
        const items = e.clipboardData?.items;
        if (!items) return;

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.type.startsWith('image/')) {
                e.preventDefault();
                const file = item.getAsFile();
                if (file) {
                    const url = await uploadImage(file);
                    if (url) {
                        const displayUrl = isPrivateFileUrl(url)
                            ? await resolveFileHref(url).catch(() => url)
                            : url;
                        const quill = (quillRef.current as any)?.getEditor();
                        const range = quill?.getSelection();
                        if (quill) {
                            const index = range ? range.index : quill.getLength();
                            quill.insertEmbed(index, 'image', displayUrl || url);
                            quill.setSelection(index + 1);
                        }
                    }
                }
                break;
            }
        }
    };

    // --- IMAGE BUTTON HANDLER ---
    const imageHandler = useCallback(() => {
        const input = document.createElement('input');
        input.setAttribute('type', 'file');
        input.setAttribute('accept', 'image/*');
        input.click();

        input.onchange = async () => {
            const file = input.files ? input.files[0] : null;
            if (file) {
                const url = await uploadImage(file);
                if (url) {
                    const displayUrl = isPrivateFileUrl(url)
                        ? await resolveFileHref(url).catch(() => url)
                        : url;
                    const quill = (quillRef.current as any)?.getEditor();
                    const range = quill?.getSelection();
                    if (quill && range) {
                        quill.insertEmbed(range.index, 'image', displayUrl || url);
                    }
                }
            }
        };
    }, []);

    // --- QUILL MODULES with MENTION ---
    const modules = useMemo(() => ({
        toolbar: {
            container: [
                ['bold', 'italic', 'underline'],
                [{ 'list': 'ordered' }, { 'list': 'bullet' }],
                ['link', 'image'],
                ['clean']
            ],
            handlers: {
                image: imageHandler
            }
        }
        // Note: mention module disabled - using Ant Design Mentions component instead
    }), [imageHandler]);

    // Get user name by ID
    const getUserName = (id: string): string => {
        const user = users.find(u => String(u.id) === id);
        return user ? user.full_name : `User ${id}`;
    };

    return (
        <div className="sales-comments-container">
            <Tabs
                className="chat-tabs"
                activeKey={activeTab}
                onChange={(key) => setActiveTab(key as 'CUSTOMER' | 'INTERNAL')}
                items={[
                    {
                        key: 'CUSTOMER',
                        label: <span><CustomerServiceOutlined /> {!isMobile && 'Chat Khách Hàng'}</span>,
                    },
                    {
                        key: 'INTERNAL',
                        label: <span><TeamOutlined /> {!isMobile && 'Chat Nội Bộ'}</span>,
                    }
                ]}
            />

            {/* Comments List */}
            <div className="comments-list">
                {filteredComments.length === 0 ? (
                    <Empty description="Chưa có tin nhắn" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                ) : (
                    <List
                        dataSource={filteredComments}
                        renderItem={(item: Comment) => (
                            <div
                                id={`comment-${item.id}`}
                                className={`comment-item ${item.sender_type === 'STAFF' ? 'staff' : 'customer'}`}
                            >
                                <div className="comment-header">
                                    <span className="comment-sender">
                                        <Avatar
                                            size="small"
                                            icon={<UserOutlined />}
                                            style={{ backgroundColor: item.sender_type === 'STAFF' ? '#272F72' : '#52c41a' }}
                                        />
                                        {item.sender_name}
                                        <Tag color={item.sender_type === 'STAFF' ? 'blue' : 'green'} style={{ marginLeft: 4 }}>
                                            {item.sender_type === 'STAFF' ? 'NV' : 'KH'}
                                        </Tag>
                                    </span>
                                    <span className="comment-time">
                                        {dayjs(item.created_at).format('DD/MM HH:mm')}
                                        {item.edited_at && <span style={{ marginLeft: 6, fontStyle: 'italic', fontSize: 11, color: '#888' }}>(đã sửa)</span>}
                                    </span>
                                </div>
                                <CommentSafeHtml
                                    className="comment-content"
                                    html={item.content}
                                />

                                {/* Show mentioned users */}
                                {item.mentioned_user_ids && (
                                    (() => {
                                        // Handle both array (TypeORM simple-array) and string
                                        const ids = Array.isArray(item.mentioned_user_ids)
                                            ? item.mentioned_user_ids
                                            : String(item.mentioned_user_ids).split(',');
                                        const validIds = ids.filter((id: string) => id && id.trim());

                                        if (validIds.length === 0) return null;

                                        return (
                                            <div className="mentioned-users-display" style={{
                                                marginTop: 8,
                                                padding: '6px 10px',
                                                background: 'linear-gradient(135deg, #f0f5ff 0%, #e6f0ff 100%)',
                                                borderRadius: 6,
                                                fontSize: 12,
                                                color: '#272F72',
                                                display: 'flex',
                                                flexWrap: 'wrap',
                                                gap: 6,
                                                alignItems: 'center'
                                            }}>
                                                <span style={{ color: '#666' }}>Đã nhắc đến:</span>
                                                {validIds.map((id: string) => (
                                                    <Tag key={id} color="blue" style={{ margin: 0 }}>
                                                        @{getUserName(id.trim())}
                                                    </Tag>
                                                ))}
                                            </div>
                                        );
                                    })()
                                )}

                                <div className="comment-actions">
                                    {canUpdate && activeTab === 'CUSTOMER' && (
                                        <Button
                                            type="text"
                                            size="small"
                                            icon={item.is_visible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                                            onClick={() => toggle(item.id)}
                                        >
                                            {item.is_visible ? 'Hiện' : 'Ẩn'}
                                        </Button>
                                    )}
                                    {canUpdate && item.sender_type === 'STAFF' && (
                                        <Button type="link" size="small" onClick={() => handleEdit(item)}>
                                            Sửa
                                        </Button>
                                    )}
                                </div>
                            </div>
                        )}
                    />
                )}
            </div>

            {/* Editor Section */}
            <div className="editor-section" onPaste={handleEditorPaste}>
                {/* Mentioned users preview (for Internal chat) */}
                {activeTab === 'INTERNAL' && mentionedUserIds.size > 0 && (
                    <div className="mentioned-preview">
                        <span className="label">Sẽ thông báo:</span>
                        {[...mentionedUserIds].map(id => (
                            <span key={id} className="user-tag">@{getUserName(id)}</span>
                        ))}
                    </div>
                )}

                {/* Mentions Input for Internal chat */}
                {activeTab === 'INTERNAL' && (
                    <div className="mentions-input-wrapper" style={{ marginBottom: 8 }}>
                        <div style={{ display: 'flex', gap: 8 }}>
                            <Mentions
                                style={{ flex: 1 }}
                                value={mentionInputValue}
                                onChange={setMentionInputValue}
                                placeholder="Gõ @ để tag đồng nghiệp..."
                                prefix={['@']}
                                onSelect={(option: any) => {
                                    // Add to tracking
                                    setMentionedUserIds(prev => new Set([...prev, String(option.key)]));

                                    // Insert mention badge into editor content
                                    const mentionHtml = `<span class="mention" data-id="${option.key}" data-value="${option.value}" contenteditable="false" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 2px 6px; border-radius: 4px; font-weight: 500; font-size: 13px; margin: 0 2px;">@${option.value}</span>&nbsp;`;

                                    // Append to current text
                                    setText(prev => prev.replace(/<\/p>$/, mentionHtml + '</p>') || mentionHtml);

                                    setMentionInputValue(''); // Clear after select
                                }}
                                options={users.map(u => ({
                                    key: String(u.id),
                                    value: u.full_name,
                                    label: (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                            <Avatar size="small" icon={<UserOutlined />} style={{ backgroundColor: '#272F72' }} />
                                            <span>{u.full_name}</span>
                                        </div>
                                    ),
                                }))}
                            />
                            <Button
                                type="primary"
                                ghost
                                onClick={() => setMentionInputValue('@')}
                                style={{ whiteSpace: 'nowrap' }}
                            >
                                + Tag
                            </Button>
                        </div>
                    </div>
                )}

                <ReactQuill
                    ref={quillRef}
                    theme="snow"
                    value={text}
                    onChange={setText}
                    modules={modules}
                    placeholder={activeTab === 'INTERNAL' ? 'Nhập nội dung chat nội bộ...' : 'Nhập nội dung trả lời khách hàng...'}
                />
            </div>

            {/* Action Buttons */}
            <div className="action-buttons">
                {editingId && (
                    <Button onClick={cancelEdit}>Hủy</Button>
                )}
                {(editingId ? canUpdate : canCreate) && <Button
                    type="primary"
                    icon={<SendOutlined />}
                    onClick={send}
                >
                    {editingId ? 'Cập nhật' : 'Gửi'}
                </Button>}
            </div>
        </div>
    );
};

export default SalesComments;