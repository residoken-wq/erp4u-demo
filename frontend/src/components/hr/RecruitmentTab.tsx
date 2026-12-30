import { formatVnDateTime } from '../../utils/dateUtils';
import { listNotice, useTabList, type LimitedList } from './useTabList';
import React, { useState, useEffect } from 'react';
import { portalLink } from '../../utils/deepLink';
import { Tabs, Table, Button, Tag, Space, Modal, Form, Input, InputNumber, Select, DatePicker, Switch, message, Tooltip, Typography, Alert, Drawer, Divider, Card, Badge, Spin, Progress, Popconfirm } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, CopyOutlined, SendOutlined, CalendarOutlined, LoadingOutlined, CheckCircleOutlined, CloseCircleOutlined, RobotOutlined, PaperClipOutlined, WarningOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import { openFileUrl } from '../../utils/privateFile';
import RichTextEditor from '../common/RichTextEditor';
import usePermission from '../../hooks/usePermission';

const { TabPane } = Tabs;
const { TextArea } = Input;
const { Paragraph, Text } = Typography;

interface CandidateEmailPreview {
    candidateId: number;
    to: string;
    subject: string;
    html: string;
    previewVersion: string;
    lastSentAt: string | null;
}

const RecruitmentTab: React.FC = () => {
    const { canUpdate } = usePermission('HR');
    const [activeKey, setActiveKey] = useState('jobs');
    
    // States
    const [jobs, setJobs] = useState<any[]>([]);
    const [candidates, loadCandidates, loadingCandidates] = useTabList<LimitedList>(
        activeKey === 'candidates', async () => (await api.get('/hr/recruitment/candidates?limit_mode=1')).data,
        [], () => message.error('Lỗi tải danh sách ứng viên'));
    const [interviews, loadInterviews, loadingInterviews] = useTabList<LimitedList>(
        activeKey === 'interviews', async () => (await api.get('/hr/recruitment/interviews?limit_mode=1')).data,
        [], () => message.error('Lỗi tải danh sách phỏng vấn'));
    const [loading, setLoading] = useState(false);

    const [candidateEmailEnabled, setCandidateEmailEnabled] = useState(false);
    const [emailPreview, setEmailPreview] = useState<CandidateEmailPreview | null>(null);
    const [previewingEmail, setPreviewingEmail] = useState(false);
    const [sendingEmail, setSendingEmail] = useState(false);

    useEffect(() => {
        if (activeKey !== 'candidates' || !canUpdate) return;
        let active = true;
        setCandidateEmailEnabled(false);
        api.get('/system/config/HR_CANDIDATE_EMAIL_ENABLED', {
            // Handle optional config errors locally, preserving the shared 401 handler.
            validateStatus: status => status !== 401,
        })
            .then(({ status, data }) => { if (active) setCandidateEmailEnabled(status === 200 && data?.value === 'true'); })
            .catch(() => { if (active) setCandidateEmailEnabled(false); });
        return () => { active = false; };
    }, [activeKey, canUpdate]);

    const openEmailPreview = async (candidateId: number) => {
        setPreviewingEmail(true);
        try {
            const { data } = await api.get(`/hr/recruitment/candidates/${candidateId}/email/preview`);
            setEmailPreview({ ...data, candidateId });
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Không thể tải bản xem trước email.');
        } finally {
            setPreviewingEmail(false);
        }
    };

    const sendCandidateEmail = async () => {
        if (!emailPreview || sendingEmail) return;
        setSendingEmail(true);
        try {
            await api.post(`/hr/recruitment/candidates/${emailPreview.candidateId}/email/send`, {
                previewVersion: emailPreview.previewVersion,
            });
            message.success('Đã gửi email cho ứng viên.');
            setEmailPreview(null);
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Không thể gửi email cho ứng viên.');
            if (error.response?.status === 409) setEmailPreview(null);
        } finally {
            setSendingEmail(false);
        }
    };

    // Modals
    const [jobModalVisible, setJobModalVisible] = useState(false);
    const [interviewModalVisible, setInterviewModalVisible] = useState(false);
    const [assessmentDrawerVisible, setAssessmentDrawerVisible] = useState(false);
    const [questionModalVisible, setQuestionModalVisible] = useState(false);
    const [editingQuestionIndex, setEditingQuestionIndex] = useState<number | null>(null);
    const [candidateDetailVisible, setCandidateDetailVisible] = useState(false);
    const [candidateDetail, setCandidateDetail] = useState<any>(null);
    const [assessmentAction, setAssessmentAction] = useState<'evaluate' | 'confirm' | null>(null);
    const [officialScore, setOfficialScore] = useState<number | null>(null);
    
    const [selectedCandidate, setSelectedCandidate] = useState<any>(null);
    const [aiLoading, setAiLoading] = useState(false);
    const [questionsCache, setQuestionsCache] = useState<Record<number, any[]>>({});
    const [form] = Form.useForm();
    const [interviewForm] = Form.useForm();
    const [assessmentForm] = Form.useForm();
    const [questionForm] = Form.useForm();

    useEffect(() => {
        if (activeKey === 'jobs') loadJobs();
    }, [activeKey]);

    const loadJobs = async () => {
        setLoading(true);
        try {
            const res = await api.get('/hr/recruitment/jobs');
            setJobs(res.data || []);
        } catch (e) {
            message.error('Lỗi tải danh sách tin tuyển dụng');
        }
        setLoading(false);
    };

    // --- JOBS ACTIONS ---
    const handleSaveJob = async (values: any) => {
        try {
            if (values.id) {
                await api.put(`/hr/recruitment/jobs/${values.id}`, values);
                message.success('Cập nhật thành công');
            } else {
                await api.post('/hr/recruitment/jobs', values);
                message.success('Tạo thành công');
            }
            setJobModalVisible(false);
            loadJobs();
        } catch (error) {
            message.error('Lỗi khi lưu dữ liệu');
        }
    };

    const deleteJob = async (id: number) => {
        Modal.confirm({
            title: 'Xác nhận xóa',
            content: 'Bạn có chắc chắn muốn xóa job này?',
            onOk: async () => {
                await api.delete(`/hr/recruitment/jobs/${id}`);
                message.success('Xóa thành công');
                loadJobs();
            }
        });
    };

    // --- CANDIDATE ACTIONS ---
    const sendAssessment = async () => {
        try {
            const values = assessmentForm.getFieldsValue();
            const questions = values.questions || [];
            if (questions.length === 0) {
                message.warning('Danh sách câu hỏi đang trống');
                return;
            }
            // Check max_score sum
            const totalScore = questions.reduce((sum: number, q: any) => sum + Number(q.max_score || 10), 0);
            if (totalScore !== 100) {
                message.warning(`Tổng điểm hiện tại là ${totalScore}. Vui lòng phân bổ lại để tổng điểm bằng 100.`);
                return;
            }

            await api.post(`/hr/recruitment/candidates/${selectedCandidate.id}/send-assessment`, { questions });
            message.success('Đã đăng bài đánh giá lên Cổng ứng viên.');
            setAssessmentDrawerVisible(false);
            loadCandidates();
        } catch {
            message.error('Không thể đăng bài đánh giá.');
        }
    }

    const copyPortalLink = (token: string) => {
        const link = portalLink(window.location.origin, 'recruitment', token);
        if (!link) { message.warning('Ứng viên chưa có token portal, không thể copy link'); return; }
        navigator.clipboard.writeText(link);
        message.success('Đã copy link portal ứng viên');
    }

    // --- INTERVIEWS ACTIONS ---
    const scheduleInterview = async (values: any) => {
        try {
            const data = {
                ...values,
                candidate_id: selectedCandidate.id,
                scheduled_at: values.scheduled_at.toISOString()
            };
            await api.post('/hr/recruitment/interviews', data);
            message.success('Đã lên lịch phỏng vấn');
            setInterviewModalVisible(false);
            loadCandidates();
            if (activeKey === 'interviews') loadInterviews();
        } catch {
            message.error('Lỗi tạo lịch phỏng vấn');
        }
    };

    const handleParseJD = async () => {
        const desc = form.getFieldValue('description');
        if (!desc || desc.trim() === '') {
            message.warning('Vui lòng nhập mô tả công việc (JD) trước khi phân tích');
            return;
        }
        setLoading(true);
        message.loading({ content: 'AI đang phân tích JD...', key: 'ai-parse' });
        try {
            const res = await api.post('/hr/recruitment/jobs/parse-requirements', { description: desc });
            form.setFieldsValue({ requirements_json: JSON.stringify(res.data, null, 2) });
            message.success({ content: 'Phân tích thành công', key: 'ai-parse' });
        } catch (e) {
            message.error({ content: 'Lỗi phân tích JD', key: 'ai-parse' });
        }
        setLoading(false);
    };

    const handleGenerateAIQuestions = async () => {
        if (!selectedCandidate) return;
        setAiLoading(true);
        message.loading({ content: 'AI đang phân tích JD & CV để tạo câu hỏi... (10-30 giây)', key: 'ai-gen', duration: 60 });
        try {
            const res = await api.post(`/hr/recruitment/candidates/${selectedCandidate.id}/generate-questions`);
            const qs = res.data?.questions || [];
            if (qs.length > 0) {
                assessmentForm.setFieldsValue({ questions: qs });
                setQuestionsCache(prev => ({ ...prev, [selectedCandidate.id]: qs }));
                message.success({ content: `Đã tạo xong ${qs.length} câu hỏi`, key: 'ai-gen' });
            } else {
                const errMsg = res.data?.error || 'Không tạo được câu hỏi (JD có thể trống)';
                message.warning({ content: errMsg, key: 'ai-gen', duration: 5 });
            }
        } catch (e: any) {
            const errDetail = e?.response?.data?.message || e?.message || 'Lỗi tạo câu hỏi chạy AI';
            message.error({ content: errDetail, key: 'ai-gen', duration: 5 });
        }
        setAiLoading(false);
    };

    const openCandidateDetail = async (record: any) => {
        setOfficialScore(null);
        setSelectedCandidate(record);
        setCandidateDetailVisible(true);
        setCandidateDetail(null);
        try {
            const res = await api.get(`/hr/recruitment/assessments/${record.id}`);
            setCandidateDetail(res.data);
        } catch (e) {
            message.error('Lỗi khi tải chi tiết đánh giá');
        }
    };

    const handleEvaluateAssessment = async () => {
        setAssessmentAction('evaluate');
        try {
            const { data } = await api.post(`/hr/recruitment/assessments/${candidateDetail.id}/evaluate`);
            setCandidateDetail(data);
            if (!data.ai_feedback) message.info('Chưa có gợi ý từ AI.');
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi lấy gợi ý từ AI');
        } finally {
            setAssessmentAction(null);
        }
    };

    const handleConfirmAssessment = async () => {
        if (officialScore === null || officialScore < 0 || officialScore > 10) return;
        setAssessmentAction('confirm');
        try {
            const { data } = await api.put(`/hr/recruitment/assessments/${candidateDetail.id}`, {
                overall_score: officialScore,
            });
            setCandidateDetail(data);
            message.success('Đã xác nhận điểm chính thức');
            loadCandidates();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi xác nhận điểm chính thức');
        } finally {
            setAssessmentAction(null);
        }
    };

    const handleApproveInterview = async () => {
        if (!candidateDetail?.id) return;
        try {
            await api.post(`/hr/recruitment/assessments/${candidateDetail.id}/approve-interview`);
            message.success('Đã xác nhận lịch phỏng vấn.');
            setCandidateDetailVisible(false);
            loadCandidates();
            if (activeKey === 'interviews') loadInterviews();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi phê duyệt phỏng vấn');
        }
    };

    const handleRejectAssessment = async () => {
        if (!candidateDetail?.id) return;
        try {
            await api.post(`/hr/recruitment/assessments/${candidateDetail.id}/reject`);
            message.success('Đã cập nhật trạng thái từ chối.');
            setCandidateDetailVisible(false);
            loadCandidates();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi từ chối ứng viên');
        }
    };

    const handleSaveQuestion = () => {
        questionForm.validateFields().then(values => {
            const questions = assessmentForm.getFieldValue('questions') || [];
            if (editingQuestionIndex !== null) {
                questions[editingQuestionIndex] = values;
            } else {
                questions.push(values);
            }
            assessmentForm.setFieldsValue({ questions: [...questions] });
            setQuestionModalVisible(false);
        });
    };

    const deleteQuestion = (index: number) => {
        const questions = assessmentForm.getFieldValue('questions') || [];
        questions.splice(index, 1);
        assessmentForm.setFieldsValue({ questions: [...questions] });
    };

    return (
        <div>
            <Tabs activeKey={activeKey} onChange={setActiveKey} size="small" type="card">
                <TabPane tab={<><Badge status="processing" /> Tin Tuyển Dụng</>} key="jobs">
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
                        <div style={{ fontSize: 16, fontWeight: 600 }}>Quản lý Tin Tuyển Dụng</div>
                        <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); form.setFieldsValue({ status: 'DRAFT', job_type: 'FULL_TIME', show_on_website: true }); setJobModalVisible(true); }}>
                            Tạo JD Mới
                        </Button>
                    </div>
                    <Table
                        size="small"
                        loading={loading}
                        dataSource={jobs}
                        rowKey="id"
                        columns={[
                            { title: 'Tiêu đề', dataIndex: 'title', key: 'title' },
                            { title: 'Loại', dataIndex: 'job_type', key: 'job_type' },
                            { title: 'Phòng ban', dataIndex: 'department', key: 'department' },
                            { title: 'Trạng thái', dataIndex: 'status', key: 'status', render: val => <Tag color={val === 'PUBLISHED' ? 'green' : 'default'}>{val}</Tag> },
                            { title: 'Hiển thị Web', dataIndex: 'show_on_website', key: 'show_on_website', render: val => val ? <Tag color="blue">Có</Tag> : <Tag>Không</Tag> },
                            {
                                title: 'Thao tác', key: 'actions', render: (_, record) => (
                                    <Space>
                                        <Button size="small" type="text" icon={<EditOutlined />} onClick={() => { form.setFieldsValue(record); setJobModalVisible(true); }} />
                                        <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => deleteJob(record.id)} />
                                    </Space>
                                )
                            }
                        ]}
                    />
                </TabPane>

                <TabPane tab="Ứng Viên" key="candidates">
                    {listNotice(candidates)}
                    <Table
                        size="small"
                        loading={loadingCandidates}
                        dataSource={candidates?.items ?? []}
                        rowKey="id"
                        columns={[
                            { title: 'Tên', dataIndex: 'name', key: 'name' },
                            { title: 'Ngày tạo', dataIndex: 'applied_at', key: 'applied_at', render: val => val ? formatVnDateTime(val) : '-' },
                            { title: 'Vị trí', key: 'job', render: (_, record) => record.job_post?.title },
                            { title: 'Điểm chính thức', dataIndex: 'overall_score', key: 'score', render: val => val != null ? <Tag color={val >= 7 ? 'green' : 'red'}>{val}</Tag> : '-' },
                            { title: 'Trạng thái', dataIndex: 'status', key: 'status', render: val => <Tag color="geekblue">{val}</Tag> },
                            { title: 'Nguồn', dataIndex: 'source', key: 'source' },
                            { title: 'CV', dataIndex: 'cv_url', key: 'cv', render: val => val ? <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={() => void openFileUrl(val)}>Xem CV</Button> : '-' },
                            {
                                title: 'Thao tác', key: 'actions', render: (_, record) => (
                                    <Space size="small" wrap>
                                        {canUpdate && candidateEmailEnabled && (
                                            <Button size="small" type="text" disabled={previewingEmail} onClick={() => openEmailPreview(record.id)}>
                                                Xem trước email
                                            </Button>
                                        )}
                                        <Tooltip title="Copy Portal Link">
                                            <Button size="small" type="text" icon={<CopyOutlined />} onClick={() => copyPortalLink(record.portal_token)} />
                                        </Tooltip>
                                        <Tooltip title="Tạo bài đánh giá trên Cổng ứng viên">
                                            <Button size="small" type="text" icon={<SendOutlined />} onClick={() => { 
                                                setSelectedCandidate(record); 
                                                assessmentForm.resetFields(); 
                                                // Restore from cache first, then from job template
                                                const cached = questionsCache[record.id];
                                                if (cached && Array.isArray(cached)) {
                                                    assessmentForm.setFieldsValue({ questions: cached });
                                                } else {
                                                    const jt = (record.job_post as any)?.assessment_template;
                                                    if (jt && Array.isArray(jt)) {
                                                        assessmentForm.setFieldsValue({ questions: jt });
                                                    } else {
                                                        assessmentForm.setFieldsValue({ questions: [] });
                                                    }
                                                }
                                                setAssessmentDrawerVisible(true); 
                                            }} />
                                        </Tooltip>
                                        <Tooltip title="Lên lịch PV">
                                            <Button size="small" type="text" icon={<CalendarOutlined />} onClick={() => { setSelectedCandidate(record); interviewForm.resetFields(); setInterviewModalVisible(true); }} />
                                        </Tooltip>
                                        {['ASSESSMENT_SENT', 'ASSESSED', 'INTERVIEW_SCHEDULED', 'HIRED', 'REJECTED'].includes(record.status) && (
                                            <Button size="small" type="text" onClick={() => openCandidateDetail(record)}>Xem bài đánh giá</Button>
                                        )}
                                    </Space>
                                )
                            }
                        ]}
                    />
                </TabPane>

                <TabPane tab="Lịch Phỏng Vấn" key="interviews">
                    {listNotice(interviews)}
                    <Table
                        size="small"
                        loading={loadingInterviews}
                        dataSource={interviews?.items ?? []}
                        rowKey="id"
                        columns={[
                            { title: 'Ứng viên', key: 'candidate', render: (_, record) => record.candidate?.name },
                            { title: 'Thời gian', dataIndex: 'scheduled_at', key: 'scheduled_at', render: val => formatVnDateTime(val, '-', 'HH:mm DD/MM/YYYY') },
                            { title: 'Hình thức', key: 'loc', render: (_, record) => record.meeting_link ? <a href={record.meeting_link} target="_blank" rel="noreferrer">Online</a> : record.location },
                            { title: 'Người PV', dataIndex: 'hr_interviewer', key: 'hr' },
                            { title: 'Ket quả', dataIndex: 'result_status', key: 'status', render: val => <Tag color={val === 'PASS' ? 'green' : (val === 'FAIL' ? 'red' : 'default')}>{val}</Tag> }
                        ]}
                    />
                </TabPane>
            </Tabs>

            {/* JOB DRAWER */}
            <Drawer 
                title={form.getFieldValue('id') ? "Cập nhật Tin Tuyển Dụng" : "Tạo Tin Tuyển Dụng mới"} 
                open={jobModalVisible} 
                onClose={() => setJobModalVisible(false)} 
                width={960}
                extra={
                    <Space>
                        <Button onClick={() => setJobModalVisible(false)}>Hủy</Button>
                        <Button type="primary" onClick={() => form.submit()} icon={<SendOutlined />}>Lưu thông tin</Button>
                    </Space>
                }
            >
                <Form form={form} layout="vertical" onFinish={handleSaveJob} requiredMark="optional">
                    <Form.Item name="id" hidden><Input /></Form.Item>
                    
                    <Card size="small" title="Thông tin cơ bản" bordered={false} style={{ marginBottom: 16, background: '#f8fafc' }}>
                        <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                            <Form.Item name="title" label="Tiêu đề JD" rules={[{ required: true, message: 'Vui lòng nhập tiêu đề' }]}><Input placeholder="VD: Nhân viên Kinh Doanh" size="large" /></Form.Item>
                            <Form.Item name="slug" label="Đường dẫn (Slug)" rules={[{ required: true, message: 'Vui lòng nhập slug' }]}><Input placeholder="vd: nhan-vien-kinh-doanh" size="large" addonBefore="/" /></Form.Item>
                            <Form.Item name="department" label="Phòng ban"><Input placeholder="VD: Phòng Kinh Doanh" /></Form.Item>
                            <Form.Item name="location" label="Địa điểm làm việc"><Input placeholder="VD: Trụ sở chính HN" /></Form.Item>
                            <Form.Item name="job_type" label="Loại hợp đồng">
                                <Select>
                                    <Select.Option value="FULL_TIME">Full Time (Toàn thời gian)</Select.Option>
                                    <Select.Option value="PART_TIME">Part Time (Bán thời gian)</Select.Option>
                                    <Select.Option value="INTERN">Thực tập sinh</Select.Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="salary_range" label="Mức lương đề xuất"><Input placeholder="VD: 10.000.000 - 15.000.000 VNĐ" /></Form.Item>
                        </div>
                    </Card>

                    <Card size="small" title="Cấu hình hiển thị" bordered={false} style={{ marginBottom: 16, background: '#f8fafc' }}>
                        <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                            <Form.Item name="status" label="Trạng thái tuyển dụng">
                                <Select>
                                    <Select.Option value="DRAFT">Nháp (Chưa công bố)</Select.Option>
                                    <Select.Option value="PUBLISHED">Đang mở (Nhận hồ sơ)</Select.Option>
                                    <Select.Option value="CLOSED">Đóng (Ngừng nhận)</Select.Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="show_on_website" label="Hiển thị trên Trang chủ Website" valuePropName="checked">
                                <Switch checkedChildren="Bật" unCheckedChildren="Tắt" />
                            </Form.Item>
                        </div>
                    </Card>

                    <Alert message="Mô tả công việc sẽ hiển thị nguyên bản trên màn hình ứng viên. Vui lòng trình bày rõ ràng, sạch sẽ." type="info" showIcon style={{ marginBottom: 16 }} />
                    <Form.Item name="description" label={<span style={{fontWeight: 600}}>Chi tiết Mô Tả Công Việc (JD)</span>} getValueProps={(v: any) => ({ value: v })}>
                        <RichTextEditor uploadModule="HR" minHeight={450} placeholder="Nhập mục tiêu công việc, yêu cầu kỹ năng, quyền lợi..." />
                    </Form.Item>

                    <Divider />
                    <Form.Item name="requirements_json" label={
                        <Space>
                            <span style={{fontWeight: 600}}>Yêu cầu năng lực (Competencies)</span>
                            <Button type="dashed" size="small" onClick={handleParseJD} disabled={loading} icon={<RobotOutlined />}>AI Phân Tích JD</Button>
                        </Space>
                    }>
                        <TextArea rows={4} placeholder='VD: {"skills": ["React"], "experience": ["2 years"]}' />
                    </Form.Item>

                    <Form.Item name="assessment_template" label={<span style={{fontWeight: 600}}>Khung câu hỏi Test Năng lực (Tùy chọn)</span>} tooltip="Danh sách bộ câu hỏi mặc định khi gửi bài Test cho ứng viên vị trí này">
                        <TextArea rows={4} placeholder='VD: [{"category": "Chuyên môn", "question": "Bạn đã có kinh nghiệm gì?"}]' />
                    </Form.Item>
                </Form>
            </Drawer>

            {/* ASSESSMENT DRAWER */}
            <Drawer
                title={`Tạo bài đánh giá cho ${selectedCandidate?.name}`}
                open={assessmentDrawerVisible}
                onClose={() => setAssessmentDrawerVisible(false)}
                width={960}
                extra={
                    <Space>
                        <Button onClick={() => setAssessmentDrawerVisible(false)}>Hủy</Button>
                        <Button type="primary" onClick={sendAssessment} icon={<SendOutlined />}>Đăng bài đánh giá</Button>
                    </Space>
                }
            >
                <Alert message="Bài đánh giá sẽ hiển thị trên Cổng ứng viên." type="info" showIcon style={{marginBottom: 16}} />
                <Button type="dashed" block style={{marginBottom: 16}} loading={aiLoading} onClick={handleGenerateAIQuestions} icon={!aiLoading ? <RobotOutlined /> : undefined}>
                    {aiLoading ? 'AI đang tạo câu hỏi và tiêu chí chấm điểm...' : 'Gợi ý câu hỏi và tiêu chí chấm điểm bằng AI'}
                </Button>
                {aiLoading && <Progress percent={99.9} status="active" showInfo={false} strokeColor={{ from: '#108ee9', to: '#87d068' }} style={{marginBottom: 16, marginTop: -8}} />}
                
                <Form form={assessmentForm} layout="vertical">
                    <Form.Item name="questions" valuePropName="dataSource">
                        <Table
                            size="small"
                            pagination={false}
                            rowKey={(r, i) => i || 0}
                            expandable={{
                                expandedRowRender: (record: any) => (
                                    <div style={{ padding: 16, background: '#fafafa' }}>
                                        <p><strong>Mục đích:</strong> {record.intent}</p>
                                        <p><strong>Ý chính cần có:</strong> {record.key_points?.join(', ')}</p>
                                        <div className="grid grid-cols-3 gap-4 mt-4">
                                            <Card size="small" title={<span style={{color: '#52c41a'}}>Xuất sắc (8-10đ)</span>}>{record.scoring_criteria?.excellent}</Card>
                                            <Card size="small" title={<span style={{color: '#272F72'}}>Tốt (5-7đ)</span>}>{record.scoring_criteria?.good}</Card>
                                            <Card size="small" title={<span style={{color: '#faad14'}}>Yếu (1-4đ)</span>}>{record.scoring_criteria?.poor}</Card>
                                        </div>
                                    </div>
                                )
                            }}
                            columns={[
                                { title: 'Danh mục', dataIndex: 'category', width: 120 },
                                { title: 'Nội dung câu hỏi', dataIndex: 'question' },
                                { title: 'Điểm', dataIndex: 'max_score', width: 80, render: val => <strong>{val}</strong> },
                                {
                                    title: 'Thao tác', width: 100, render: (_, record, index) => (
                                        <Space>
                                            <Button size="small" type="text" icon={<EditOutlined />} onClick={() => {
                                                setEditingQuestionIndex(index);
                                                questionForm.setFieldsValue(record);
                                                setQuestionModalVisible(true);
                                            }} />
                                            <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => deleteQuestion(index)} />
                                        </Space>
                                    )
                                }
                            ]}
                            summary={pageData => {
                                let totalScore = 0;
                                pageData.forEach(({ max_score }) => {
                                    totalScore += Number(max_score || 10);
                                });
                                return (
                                    <Table.Summary.Row>
                                        <Table.Summary.Cell index={0} colSpan={2}><strong style={{float: 'right'}}>Tổng điểm:</strong></Table.Summary.Cell>
                                        <Table.Summary.Cell index={1}>
                                            <Text type={totalScore === 100 ? 'success' : 'danger'}><strong>{totalScore}</strong> / 100</Text>
                                        </Table.Summary.Cell>
                                        <Table.Summary.Cell index={2}></Table.Summary.Cell>
                                    </Table.Summary.Row>
                                );
                            }}
                        />
                    </Form.Item>
                    <Button type="dashed" block icon={<PlusOutlined />} onClick={() => {
                        setEditingQuestionIndex(null);
                        questionForm.resetFields();
                        questionForm.setFieldsValue({ max_score: 10, scoring_criteria: { excellent: '', good: '', poor: '' }});
                        setQuestionModalVisible(true);
                    }}>Thêm câu hỏi thủ công</Button>
                </Form>
            </Drawer>

            {/* EDIT QUESTION MODAL */}
            <Modal title={editingQuestionIndex !== null ? "Chỉnh sửa câu hỏi" : "Thêm câu hỏi mới"} open={questionModalVisible} onCancel={() => setQuestionModalVisible(false)} onOk={handleSaveQuestion} width={800}>
                <Form form={questionForm} layout="vertical">
                    <div className="grid grid-cols-3 gap-4">
                        <Form.Item name="category" label="Danh mục" rules={[{ required: true }]} className="col-span-2"><Input /></Form.Item>
                        <Form.Item name="max_score" label="Điểm tối đa" rules={[{ required: true }]}><Input type="number" /></Form.Item>
                    </div>
                    <Form.Item name="question" label="Nội dung câu hỏi" rules={[{ required: true }]}><TextArea rows={2} /></Form.Item>
                    <Form.Item name="intent" label="Mục đích đánh giá"><Input /></Form.Item>
                    
                    <Divider orientation="left" plain>Tiêu chí chấm điểm</Divider>
                    <div className="grid grid-cols-3 gap-4">
                        <Form.Item name={['scoring_criteria', 'excellent']} label="Xuất sắc (8-10đ)"><TextArea rows={4} /></Form.Item>
                        <Form.Item name={['scoring_criteria', 'good']} label="Tốt (5-7đ)"><TextArea rows={4} /></Form.Item>
                        <Form.Item name={['scoring_criteria', 'poor']} label="Yếu (1-4đ)"><TextArea rows={4} /></Form.Item>
                    </div>
                </Form>
            </Modal>

            <Modal
                title="Xem trước email ứng viên"
                open={!!emailPreview}
                width={720}
                okText="Gửi"
                cancelText="Đóng"
                confirmLoading={sendingEmail}
                cancelButtonProps={{ disabled: sendingEmail }}
                closable={!sendingEmail}
                maskClosable={!sendingEmail}
                keyboard={!sendingEmail}
                onOk={sendCandidateEmail}
                onCancel={() => setEmailPreview(null)}
            >
                {emailPreview && (
                    <Space direction="vertical" style={{ width: '100%' }}>
                        {emailPreview.lastSentAt && (
                            <Alert type="warning" showIcon message={`Đã gửi email cho ứng viên này lúc ${formatVnDateTime(emailPreview.lastSentAt)}. Kiểm tra trước khi gửi lại.`} />
                        )}
                        <div><Text strong>Người nhận</Text> {emailPreview.to}</div>
                        <div><Text strong>Tiêu đề</Text> {emailPreview.subject}</div>
                        <iframe title="Nội dung email ứng viên" sandbox="" srcDoc={emailPreview.html} style={{ width: '100%', height: 280, border: '1px solid #d9d9d9' }} />
                    </Space>
                )}
            </Modal>

            {/* CANDIDATE DETAIL DRAWER */}
            <Drawer title={`Hồ sơ ứng viên: ${selectedCandidate?.name}`} open={candidateDetailVisible} onClose={() => setCandidateDetailVisible(false)} width={960}>
                {selectedCandidate && (
                    <div className="mb-6">
                        <div className="flex gap-4 mb-4">
                            <div><strong>Vị trí:</strong> {selectedCandidate.job_post?.title}</div>
                            <div><strong>Email:</strong> {selectedCandidate.email}</div>
                            <div><strong>SĐT:</strong> {selectedCandidate.phone}</div>
                            {selectedCandidate.cv_url && <div><Button type="link" style={{ padding: 0, height: 'auto' }} icon={<PaperClipOutlined />} onClick={() => void openFileUrl(selectedCandidate.cv_url)}>Xem CV</Button></div>}
                        </div>
                        <div className="flex gap-4">
                            <div><strong>Trạng thái:</strong> <Tag color="geekblue">{candidateDetail?.candidate?.status ?? selectedCandidate.status}</Tag></div>
                            <div><strong>Điểm chính thức:</strong> {candidateDetail?.candidate?.overall_score ?? selectedCandidate.overall_score ?? '—'}</div>
                        </div>
                    </div>
                )}

                {candidateDetail ? (
                    <>
                        {candidateDetail.status === 'PENDING' && <Alert message="Ứng viên chưa nộp bài đánh giá." type="info" showIcon />}
                        {canUpdate && candidateDetail.status === 'SUBMITTED' && (
                            <Space wrap style={{ marginBottom: 16 }}>
                                <Button loading={assessmentAction === 'evaluate'} disabled={assessmentAction === 'confirm'} onClick={handleEvaluateAssessment}>
                                    Đánh giá bằng AI
                                </Button>
                                {candidateDetail.candidate?.status === 'ASSESSMENT_SENT' && (
                                    <>
                                        <InputNumber aria-label="Điểm chính thức" placeholder="Điểm (0–10)" min={0} max={10} precision={2}
                                            value={officialScore} onChange={setOfficialScore} disabled={assessmentAction !== null} />
                                        <Button type="primary" loading={assessmentAction === 'confirm'}
                                            disabled={officialScore === null || assessmentAction === 'evaluate'} onClick={handleConfirmAssessment}>
                                            Xác nhận điểm chính thức
                                        </Button>
                                    </>
                                )}
                            </Space>
                        )}
                        {canUpdate && candidateDetail.candidate?.status === 'ASSESSED' && (
                            <div style={{ marginBottom: 16 }}>
                                <Space wrap>
                                    <Popconfirm
                                        title="Xác nhận mời phỏng vấn?"
                                        description="Tạo lịch phỏng vấn trên Cổng ứng viên."
                                        onConfirm={handleApproveInterview}
                                        okText="Xác nhận"
                                        cancelText="Hủy"
                                    >
                                        <Button type="primary" size="small" icon={<CheckCircleOutlined />}>
                                            Xác nhận & Mời PV
                                        </Button>
                                    </Popconfirm>
                                    <Popconfirm
                                        title="Xác nhận từ chối ứng viên?"
                                        description="Cập nhật hồ sơ sang trạng thái Từ chối."
                                        onConfirm={handleRejectAssessment}
                                        okText="Từ chối"
                                        cancelText="Hủy"
                                        okButtonProps={{ danger: true }}
                                    >
                                        <Button danger size="small" icon={<CloseCircleOutlined />}>
                                            Từ chối
                                        </Button>
                                    </Popconfirm>
                                </Space>
                            </div>
                        )}
                        {candidateDetail.ai_feedback && (
                            <Card
                                title="Gợi ý của AI — cần người duyệt"
                                size="small"
                                style={{ marginBottom: 16, background: '#f8fafc' }}
                            >
                                <div className="mb-4"><strong>Điểm gợi ý:</strong> {candidateDetail.ai_feedback.score ?? '—'} / 10</div>
                                <div className="grid grid-cols-2 gap-4 mb-4">
                                    <div>
                                        <strong>Đề xuất AI: </strong> 
                                        <Tag color={candidateDetail.ai_feedback.recommendation === 'HIRE' ? 'green' : (candidateDetail.ai_feedback.recommendation === 'REJECT' ? 'red' : 'orange')}>
                                            {candidateDetail.ai_feedback.recommendation}
                                        </Tag>
                                    </div>
                                    <div>
                                        <strong>Có dấu hiệu copy/AI: </strong>
                                        {candidateDetail.ai_feedback.duplication_flag ? <Tag color="red">Có nghi ngờ</Tag> : <Tag color="green">An toàn</Tag>}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-6">
                                    <div>
                                        <h4 className="text-green-600 font-semibold mb-2"><CheckCircleOutlined /> Điểm mạnh</h4>
                                        <ul className="list-disc pl-5">
                                            {candidateDetail.ai_feedback.pros?.map((p: string, i: number) => <li key={i}>{p}</li>)}
                                        </ul>
                                    </div>
                                    <div>
                                        <h4 className="text-orange-500 font-semibold mb-2"><WarningOutlined /> Cần cải thiện</h4>
                                        <ul className="list-disc pl-5">
                                            {candidateDetail.ai_feedback.cons?.map((p: string, i: number) => <li key={i}>{p}</li>)}
                                        </ul>
                                    </div>
                                </div>
                            </Card>
                        )}

                        {candidateDetail.questions_json && candidateDetail.answers_json && (
                            <Card title="Bài Test Đánh Giá" size="small">
                                {candidateDetail.questions_json.map((q: any, i: number) => {
                                    const answer = candidateDetail.answers_json.find((a: any) =>
                                        a.question_id != null && q.id != null && String(a.question_id) === String(q.id)
                                    )?.answer_text ?? (candidateDetail.answers_json[i]?.question === q.question
                                        ? candidateDetail.answers_json[i].answer_text
                                        : undefined);
                                    return (
                                        <div key={i} className="mb-6 pb-6 border-b border-gray-100 last:border-0 last:mb-0 last:pb-0">
                                            <div className="font-medium mb-2"><span className="text-gray-500">Câu {i + 1} ({q.max_score}đ):</span> {q.question}</div>
                                            <div className="bg-gray-50 p-4 rounded text-gray-700 whitespace-pre-wrap">
                                                {answer || <span className="text-gray-400 italic">Ứng viên chưa trả lời câu này</span>}
                                            </div>
                                        </div>
                                    )
                                })}
                            </Card>
                        )}
                    </>
                ) : (
                    <div style={{ textAlign: 'center', padding: 50 }}><Spin /> Đang tải chi tiết...</div>
                )}
            </Drawer>

            {/* SCHEDULE INTERVIEW MODAL */}
            <Modal title={`Lên lịch phỏng vấn cho ${selectedCandidate?.name}`} visible={interviewModalVisible} onCancel={() => setInterviewModalVisible(false)} onOk={() => interviewForm.submit()}>
                <Form form={interviewForm} layout="vertical" onFinish={scheduleInterview}>
                    <Form.Item name="scheduled_at" label="Thời gian" rules={[{ required: true }]}><DatePicker showTime format="YYYY-MM-DD HH:mm" style={{width: '100%'}} /></Form.Item>
                    <Form.Item name="location" label="Địa điểm (Offline)"><Input placeholder="VP chính..." /></Form.Item>
                    <Form.Item name="meeting_link" label="Link Meeting (Online)"><Input placeholder="https://meet.google.com/..." /></Form.Item>
                    <Form.Item name="hr_interviewer" label="Người phỏng vấn"><Input /></Form.Item>
                </Form>
            </Modal>
        </div>
    );
};

export default RecruitmentTab;
