import React, { useState, useEffect, useRef } from 'react';
import { Button, message, Modal, Input } from 'antd';
import { CaretRightOutlined, PauseOutlined } from '@ant-design/icons';
import api from '../utils/api';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import { getApiErrorMessage } from '../utils/projectLabels';

dayjs.extend(duration);

interface RunningTimerPayload {
    id?: number;
    task_id?: number;
    start_time?: string | null;
}

let inFlightMyRunningTimer: {
    userKey: string;
    promise: Promise<RunningTimerPayload | null>;
} | null = null;

function fetchMyRunningTimerOnce(userKey: string): Promise<RunningTimerPayload | null> {
    if (inFlightMyRunningTimer && inFlightMyRunningTimer.userKey === userKey) {
        return inFlightMyRunningTimer.promise;
    }
    const promise = api.get('/tasks/my-running-timer')
        .then((res) => (res?.data && typeof res.data === 'object' ? (res.data as RunningTimerPayload) : null))
        .finally(() => {
            if (inFlightMyRunningTimer?.promise === promise) {
                inFlightMyRunningTimer = null;
            }
        });
    inFlightMyRunningTimer = { userKey, promise };
    return promise;
}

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
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [logDescription, setLogDescription] = useState('');
    const mountedRef = useRef(true);
    const taskSeqRef = useRef(0);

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
        } else {
            setIsRunning(false);
            setSeconds(0);
        }
    };

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            taskSeqRef.current += 1;
        };
    }, []);

    useEffect(() => {
        taskSeqRef.current += 1;
        setIsModalOpen(false);
        setLogDescription('');
        return () => {
            taskSeqRef.current += 1;
        };
    }, [taskId]);

    useEffect(() => {
        if (!isRunning) return;
        const intervalId = setInterval(() => {
            setSeconds(prev => prev + 1);
        }, 1000);
        return () => {
            clearInterval(intervalId);
        };
    }, [isRunning]);

    useEffect(() => {
        let active = true;
        const reqSeq = taskSeqRef.current;

        if (hasControlledRunningState) {
            if (runningLoaded === false) {
                applyRunningStart(null);
            } else {
                applyRunningStart(runningSince);
            }
            return () => {
                active = false;
            };
        }

        setIsRunning(false);
        setSeconds(0);
        const checkRunningTimer = async () => {
            try {
                const running = await fetchMyRunningTimerOnce(String(user.id ?? 'anon'));
                if (!active || !mountedRef.current || taskSeqRef.current !== reqSeq) return;
                const matchedStart =
                    running && Number(running.task_id) === Number(taskId)
                        ? running.start_time
                        : null;

                applyRunningStart(matchedStart);
            } catch (e) {
                if (!active || !mountedRef.current || taskSeqRef.current !== reqSeq) return;
                console.error('Lỗi kiểm tra bộ đếm giờ', e);
            }
        };
        void checkRunningTimer();

        return () => {
            active = false;
        };
    }, [taskId, runningSince, runningLoaded]);

    const handleStart = async () => {
        const reqTaskId = taskId;
        const reqSeq = taskSeqRef.current;
        const isStale = () => !mountedRef.current || taskSeqRef.current !== reqSeq;
        try {
            await api.post(`/tasks/${reqTaskId}/start-timer`, { user_id: user.id });
            if (isStale()) return;
            setIsRunning(true);
            setSeconds(0);
            message.success('Đã bắt đầu tính giờ');
            if (onUpdate) onUpdate();
        } catch (e) {
            if (isStale()) return;
            message.error(getApiErrorMessage(e, 'Không thể bắt đầu tính giờ'));
        }
    };

    const handleStopClick = () => {
        setIsModalOpen(true);
    };

    const handleConfirmStop = async () => {
        const reqTaskId = taskId;
        const reqSeq = taskSeqRef.current;
        const isStale = () => !mountedRef.current || taskSeqRef.current !== reqSeq;
        try {
            await api.post(`/tasks/${reqTaskId}/stop-timer`, {
                user_id: user.id,
                description: logDescription
            });
            if (isStale()) return;
            setIsRunning(false);
            setSeconds(0);
            setIsModalOpen(false);
            setLogDescription('');
            message.success('Đã dừng và ghi lại thời gian làm việc');
            if (onUpdate) onUpdate();
        } catch (e) {
            if (isStale()) return;
            message.error(getApiErrorMessage(e, 'Không thể dừng tính giờ'));
        }
    };

    const formatTime = (totalSeconds: number) => {
        const h = Math.floor(totalSeconds / 3600);
        const m = Math.floor((totalSeconds % 3600) / 60);
        const s = totalSeconds % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    // Khi danh sách đồng hồ ở cha chưa tải xong hoặc lỗi, không hiện nút "Bắt đầu làm" để tránh bấm sai.
    if (hasControlledRunningState && runningLoaded === false && !isRunning && !isModalOpen) return null;

    // Việc đã hoàn thành: không mời bắt đầu tính giờ mới, nhưng vẫn hiện đồng hồ nếu đang chạy để người dùng dừng được.
    if (hideStartButton && !isRunning && !isModalOpen) return null;

    return (
        <div style={{ display: 'inline-block', maxWidth: '100%' }}>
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
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: compact ? 'flex-end' : undefined, gap: compact ? 4 : 10 }}>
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
