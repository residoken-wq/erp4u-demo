import React, { useState, useEffect, useRef } from 'react';
import { Button, message, Modal, Input } from 'antd';
import { CaretRightOutlined, PauseOutlined } from '@ant-design/icons';
import api from '../utils/api';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import { getApiErrorMessage } from '../utils/projectLabels';

dayjs.extend(duration);

interface TaskTimerProps {
    taskId: number;
    onUpdate?: () => void;
    /** Nút nhỏ, hợp với dòng bảng. */
    compact?: boolean;
    /** Ẩn nút "Bắt đầu làm" khi không có đồng hồ đang chạy (vd. việc đã hoàn thành). */
    hideStartButton?: boolean;
    /** Thời điểm bắt đầu (ISO string) đã tải sẵn từ cha; null nếu không có đồng hồ đang chạy. */
    runningSince?: string | null;
    /** Báo cho TaskTimer biết cha đã tải xong danh sách đồng hồ đang chạy để không gọi /tasks/:id/logs. */
    runningLoaded?: boolean;
}

const TaskTimer: React.FC<TaskTimerProps> = ({
    taskId,
    onUpdate,
    compact = false,
    hideStartButton = false,
    runningSince,
    runningLoaded,
}) => {
    const [isRunning, setIsRunning] = useState(false);
    const [seconds, setSeconds] = useState(0);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [logDescription, setLogDescription] = useState('');

    const user = (() => {
        try { return JSON.parse(localStorage.getItem('user') || '{}'); }
        catch { return {}; }
    })();

    const hasControlledRunningState = runningLoaded !== undefined || runningSince !== undefined;

    const applyRunningStart = (startTimeValue?: string | Date | null) => {
        if (startTimeValue) {
            setIsRunning(true);
            const startTime = dayjs(startTimeValue);
            const diff = Math.max(0, dayjs().diff(startTime, 'second'));
            setSeconds(diff);
            startLocalTimer();
        } else {
            setIsRunning(false);
            setSeconds(0);
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        }
    };

    useEffect(() => {
        if (hasControlledRunningState) {
            if (runningLoaded === false) {
                applyRunningStart(null);
            } else {
                applyRunningStart(runningSince);
            }
        } else {
            checkRunningTimer();
        }
        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        };
    }, [taskId, runningSince, runningLoaded]);

    const checkRunningTimer = async () => {
        try {
            // Check if user has an active timer for this task
            // We need an endpoint to check active status specifically, or we check logs
            const res = await api.get(`/tasks/${taskId}/logs`);
            const logs = res.data;
            const activeLog = logs.find((l: any) => l.user_id === user.id && !l.end_time);

            applyRunningStart(activeLog ? activeLog.start_time : null);
        } catch (e) { console.error('Lỗi kiểm tra bộ đếm giờ', e); }
    };

    const startLocalTimer = () => {
        if (intervalRef.current) clearInterval(intervalRef.current);
        intervalRef.current = setInterval(() => {
            setSeconds(prev => prev + 1);
        }, 1000);
    };

    const handleStart = async () => {
        try {
            await api.post(`/tasks/${taskId}/start-timer`, { user_id: user.id });
            setIsRunning(true);
            setSeconds(0);
            message.success('Đã bắt đầu tính giờ');
            startLocalTimer();
            if (onUpdate) onUpdate();
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể bắt đầu tính giờ')); }
    };

    const handleStopClick = () => {
        setIsModalOpen(true);
    };

    const handleConfirmStop = async () => {
        try {
            await api.post(`/tasks/${taskId}/stop-timer`, {
                user_id: user.id,
                description: logDescription
            });
            setIsRunning(false);
            setSeconds(0);
            if (intervalRef.current) clearInterval(intervalRef.current);
            setIsModalOpen(false);
            setLogDescription('');
            message.success('Đã dừng và ghi lại thời gian làm việc');
            if (onUpdate) onUpdate();
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể dừng tính giờ')); }
    };

    const formatTime = (totalSeconds: number) => {
        const h = Math.floor(totalSeconds / 3600);
        const m = Math.floor((totalSeconds % 3600) / 60);
        const s = totalSeconds % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    // Việc đã hoàn thành: không mời bắt đầu tính giờ mới, nhưng vẫn hiện đồng hồ nếu đang chạy để người dùng dừng được.
    if (hideStartButton && !isRunning && !isModalOpen) return null;

    return (
        <div style={{ display: 'inline-block' }}>
            {!isRunning ? (
                compact ? (
                    <Button
                        size="small"
                        icon={<CaretRightOutlined style={{ color: '#389e0d' }} />}
                        onClick={handleStart}
                    >
                        Bắt đầu làm
                    </Button>
                ) : (
                    <Button
                        type="primary"
                        shape="round"
                        icon={<CaretRightOutlined />}
                        onClick={handleStart}
                        style={{ backgroundColor: '#52c41a', borderColor: '#52c41a' }}
                    >
                        Bắt đầu làm
                    </Button>
                )
            ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 6 : 10 }}>
                    <div style={{
                        fontFamily: 'monospace',
                        fontSize: compact ? 13 : 16,
                        fontWeight: 'bold',
                        color: '#272F72',
                        padding: compact ? '1px 8px' : '4px 12px',
                        background: '#e6f7ff',
                        borderRadius: 16,
                        fontVariantNumeric: 'tabular-nums',
                    }}>
                        {formatTime(seconds)}
                    </div>
                    <Button
                        danger
                        shape="round"
                        size={compact ? 'small' : 'middle'}
                        icon={<PauseOutlined />}
                        onClick={handleStopClick}
                    >
                        Dừng
                    </Button>
                </div>
            )}

            <Modal
                okText="Lưu"
                cancelText="Huỷ"
                title="Ghi nhật ký công việc"
                open={isModalOpen}
                onOk={handleConfirmStop}
                onCancel={() => setIsModalOpen(false)}
            >
                <p>Mô tả công việc đã làm</p>
                <Input.TextArea
                    rows={3}
                    value={logDescription}
                    onChange={e => setLogDescription(e.target.value)}
                    placeholder="Ví dụ: Đã sửa lỗi đăng nhập..."
                />
            </Modal>
        </div>
    );
};

export default TaskTimer;
