import { formatVnDateTime } from '../utils/dateUtils';
import React, { useEffect, useRef, useState } from 'react';
import { Table, Button, message, Card, Modal, Form, Input, Select, Tag, Space, Popconfirm, Row, Col, Divider, Tabs, Drawer, List, DatePicker, InputNumber, Typography, Alert } from 'antd';
import { PlusOutlined, ReloadOutlined, EditOutlined, DeleteOutlined, ScissorOutlined, BankOutlined, DollarOutlined, ExperimentOutlined, AppstoreOutlined, TagsOutlined, CalendarOutlined, WarningOutlined } from '@ant-design/icons';
import api, { isRequestTimeoutError } from '../utils/api';
import { catalogDeleteErrorMessage } from '../utils/catalogLifecycle';
import { fetchLookup } from '../utils/lookups';
import { SAVED_BUT_RELOAD_FAILED_MESSAGE } from '../utils/requestTimeout';
import { buildRoutingConfirmPrompt, extractSupplierPriceErrorMessage, parseVndInput } from '../utils/manufacturerPriceHelper';
import { formatRoutingValidityText, getRoutingPriceValidity, routingValidityTag } from '../utils/routingPriceValidity';
import usePermission from '../hooks/usePermission';
import dayjs, { type Dayjs } from 'dayjs';

const { Option } = Select;
const { RangePicker } = DatePicker;
const { Text } = Typography;
type StockDateRange = [Dayjs | null, Dayjs | null] | null;
const SUPPLIER_PRICE_PERMISSION_MODULES = ['INVENTORY', 'PURCHASE'];
const formatCurrencyValue = (raw: unknown): string => {
  if (raw === null || raw === undefined || raw === '') return '-';
  const num = Number(raw);
  return Number.isFinite(num) ? `${num.toLocaleString()} ₫` : String(raw);
};

const supplierModules = ['INVENTORY', 'PURCHASE'];

const ManufacturersPage: React.FC = () => {
  const { canCreate, canUpdate, canDelete } = usePermission(supplierModules);
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  
  // UI State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [priceDrawerOpen, setPriceDrawerOpen] = useState(false);
  const [currentManu, setCurrentManu] = useState<any>(null);
  
  // Data for Pricing
  const [priceList, setPriceList] = useState<any[]>([]);
  const [pricesLoadFailed, setPricesLoadFailed] = useState(false);
  const [savingPrice, setSavingPrice] = useState(false);
  // Chỉ nhận phản hồi của lần tải gần nhất: đổi nhà gia công khi request cũ còn chạy không ghi đè drawer mới
  const pricesRequestSeq = useRef(0);
  const stocksRequestSeq = useRef(0);
  const [routingPrices, setRoutingPrices] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]); 
  const { canView: canViewProcesses, canCreate: canSeedProcesses } = usePermission('PRODUCTION');
  const { canDelete: canDeleteMaterialPrice } = usePermission(SUPPLIER_PRICE_PERMISSION_MODULES);
  const [processError, setProcessError] = useState('');
  const [processSearch, setProcessSearch] = useState('');
  const [processes, setProcesses] = useState<any[]>([]); 
  const [products, setProducts] = useState<any[]>([]); 
  
  // Form Pricing
  const [activePriceTab, setActivePriceTab] = useState('PROCESS');
  const [selItemId, setSelItemId] = useState(null);
  const [selProductId, setSelProductId] = useState(null);
  const [inputPrice, setInputPrice] = useState<number | null>(null);
  const [dateRange, setDateRange] = useState<any>([]);

  // Sửa giá công đoạn trên từng dòng định tuyến
  const [editRouting, setEditRouting] = useState<any>(null);
  const [editPrice, setEditPrice] = useState<number | null>(null);
  const [editRange, setEditRange] = useState<any>([]);
  const [editSaving, setEditSaving] = useState(false);

  // Tồn kho NPL (Supplier Stock)
  const [supplierStocks, setSupplierStocks] = useState<any[]>([]);
  const [supplierTransactions, setSupplierTransactions] = useState<any[]>([]);
  const [transactionsTruncated, setTransactionsTruncated] = useState(false);
  const [stockDateRange, setStockDateRange] = useState<StockDateRange>(null);

  const [form] = Form.useForm();

  // 1. Fetch Data
  // Trả về true nếu tải được; silent = true khi caller tự báo lỗi (vd: sau khi lưu)
  const fetchData = async (silent = false): Promise<boolean> => {
    setLoading(true);
    try {
        const res = await api.get('/suppliers?types=PROCESSING,MIX&lite=1');
        setData(Array.isArray(res.data) ? res.data : []);
        return true;
    } catch(e) {
        if (!silent && !isRequestTimeoutError(e)) message.error('Lỗi tải dữ liệu');
        return false;
    } finally {
        setLoading(false);
    }
  };

  useEffect(() => {
      fetchData();
      api.get('/lookups/materials').then(({ data }) => {
          setMaterials(data.map((m: any) => ({ label: m.code + ' - ' + m.name, value: m.id })));
      }).catch((e) => {
          if (!isRequestTimeoutError(e)) message.error('Lỗi tải nguyên liệu');
      });
      api.get('/lookups/products').then(({ data }) => {
          setProducts(data.map((p: any) => ({ label: p.sku + ' - ' + p.name, value: p.id })));
      }).catch((e) => {
          if (!isRequestTimeoutError(e)) message.error('Lỗi tải sản phẩm');
      });
  }, []);

  useEffect(() => {
      setProcesses([]);
      setProcessError('');
      let active = true;
      const loadProcesses = async () => {
          try {
              if (!canViewProcesses) {
                  const rows = await fetchLookup(api.get, 'processes', processSearch);
                  if (active) setProcesses(rows.map(p => ({ label: p.name, value: p.id })));
                  return;
              }
              let { data } = await api.get('/processes');
              if (active && canSeedProcesses && !data?.length) {
                  await api.post('/processes/seed');
                  ({ data } = await api.get('/processes'));
              }
              if (active) setProcesses((data || []).map((p: any) => ({ label: p.name + ' (' + p.unit + ')', value: p.id })));
          } catch (error: any) {
              if (active) setProcessError(canViewProcesses && error.response?.status === 403 ? 'Cần quyền PRODUCTION để tải danh mục công đoạn.' : 'Lỗi tải công đoạn.');
          }
      };
      loadProcesses();
      return () => { active = false; };
  }, [canViewProcesses, canSeedProcesses, processSearch]);

  // 2. Save Manufacturer
  const handleSave = async (values: any) => {
      if (!(editingItem ? canUpdate : canCreate)) return;
      try {
          const payload = { ...values };
          if(editingItem) await api.put(`/suppliers/${editingItem.id}`, payload);
          else await api.post(`/suppliers`, payload);
      } catch(e) { message.error('Lỗi lưu'); return; }
      message.success('Thành công'); setIsModalOpen(false);
      if (!(await fetchData(true))) message.warning(SAVED_BUT_RELOAD_FAILED_MESSAGE);
  };

  const handleDelete = async (id: number) => {
      if (!canDelete) return;
      try { await api.delete(`/suppliers/${id}`); } catch(e: any) { message.error(catalogDeleteErrorMessage(e, 'Lỗi xóa')); return; }
      if (!(await fetchData(true))) message.warning('Đã xóa, nhưng tải lại danh sách lỗi — bấm Làm mới');
  };

  // 3. Price List Logic
  const openPriceList = async (manu: any) => {
      setCurrentManu(manu);
      // Logic chọn Tab mặc định thông minh hơn
      if (manu.type === 'MIX') setActivePriceTab('PROCESS'); // Hoặc MATERIAL tùy ưu tiên
      else setActivePriceTab('PROCESS');
      
      setPriceDrawerOpen(true);
      setPriceList([]);
      setRoutingPrices([]);
      setSupplierStocks([]);
      setSupplierTransactions([]);
      setTransactionsTruncated(false);
      setSelItemId(null); setSelProductId(null); setInputPrice(null);
      setDateRange([]); 
      setStockDateRange(null);
      loadPrices(manu.id);
      loadSupplierStocks(manu.id, null);
  };

  const loadPrices = async (id: number): Promise<boolean> => {
      const seq = ++pricesRequestSeq.current;
      try {
          const res = await api.get(`/suppliers/${id}`);
          if (seq !== pricesRequestSeq.current) return true;
          setPriceList(Array.isArray(res.data?.price_list) ? res.data.price_list : []);
          setRoutingPrices(Array.isArray(res.data?.routings) ? res.data.routings : []);
          setPricesLoadFailed(false);
          return true;
      } catch (e) {
          if (seq !== pricesRequestSeq.current) return true;
          setPriceList([]);
          setRoutingPrices([]);
          setPricesLoadFailed(true);
          return false;
      }
  };

  const loadSupplierStocks = async (id: number, dates: StockDateRange) => {
      const seq = ++stocksRequestSeq.current;
      try {
          let url = `/inventory/supplier-stocks/${id}`;
          if (dates?.[0] && dates[1]) {
              const startDate = dates[0].startOf('day').toISOString();
              const endDate = dates[1].endOf('day').toISOString();
              url += `?startDate=${startDate}&endDate=${endDate}`;
          }
          const res = await api.get(url);
          if (seq !== stocksRequestSeq.current) return;
          setSupplierStocks(res.data.stocks || []);
          setSupplierTransactions(res.data.transactions || []);
          setTransactionsTruncated(Boolean(res.data.transactions_truncated));
      } catch (e) {
          if (seq !== stocksRequestSeq.current) return;
          setSupplierStocks([]);
          setSupplierTransactions([]);
          setTransactionsTruncated(false);
      }
  };

  const submitSupplierPrice = async (confirmRouting = false) => {
      const payload = {
          supplierId: currentManu.id,
          itemId: selItemId,
          itemType: activePriceTab,
          productId: activePriceTab === 'PROCESS' ? selProductId : null,
          price: Number(inputPrice),
          isPreferred: true,
          // Giá công đoạn lưu ngày nghiệp vụ YYYY-MM-DD; giá NPL giữ định dạng cũ
          validFrom: dateRange && dateRange[0] ? (activePriceTab === 'PROCESS' ? dateRange[0].format('YYYY-MM-DD') : dateRange[0].toISOString()) : null,
          validTo: dateRange && dateRange[1] ? (activePriceTab === 'PROCESS' ? dateRange[1].format('YYYY-MM-DD') : dateRange[1].toISOString()) : null,
          ...(confirmRouting ? { confirmRouting: true } : {}),
      };
      await api.post(`/suppliers/price`, payload);
      message.success('Đã lưu giá');
      // Xoá ô nhập ngay khi lưu xong (giữ sản phẩm + thời hạn để nhập tiếp), kể cả khi tải lại bảng giá lỗi
      setSelItemId(null); setInputPrice(null);
      if (!(await loadPrices(currentManu.id))) message.warning(SAVED_BUT_RELOAD_FAILED_MESSAGE);
  };

  const runPriceSave = async (confirmRouting: boolean) => {
      setSavingPrice(true);
      try {
          await submitSupplierPrice(confirmRouting);
      } finally {
          setSavingPrice(false);
      }
  };

  const handleAddPrice = async () => {
      if (!canCreate) return;
      if(!selItemId) return message.warning('Chọn hạng mục');
      if(activePriceTab === 'PROCESS' && !selProductId) return message.warning('Chọn Sản phẩm áp dụng');
      if (!Number.isFinite(Number(inputPrice)) || Number(inputPrice) <= 0) return message.warning('Nhập giá lớn hơn 0');
      if (savingPrice) return;

      try {
          await runPriceSave(false);
      } catch(e: any) {
          if (e?.response?.status === 409) {
              const confirmPrompt = buildRoutingConfirmPrompt(
                  e?.response?.data,
                  currentManu?.name,
                  Number(inputPrice),
              );
              if (confirmPrompt) {
                  Modal.confirm({
                      title: confirmPrompt.title,
                      content: confirmPrompt.content,
                      okText: 'Đồng ý',
                      cancelText: 'Hủy',
                      onOk: async () => {
                          try {
                              await runPriceSave(true);
                          } catch (confirmErr: any) {
                              if (confirmErr?.response?.status !== 403) message.error(extractSupplierPriceErrorMessage(confirmErr)); // 403 đã có thông báo từ api interceptor
                          }
                      },
                  });
                  return;
              }
          }
          if (e?.response?.status !== 403) message.error(extractSupplierPriceErrorMessage(e)); // 403 đã có thông báo từ api interceptor
      }
  };

  const handleRemovePrice = async (priceId: number) => {
      if (!canDeleteMaterialPrice) {
          message.error('Bạn không có quyền xóa giá nguyên liệu');
          return;
      }
      try {
          await api.delete(`/suppliers/material-price/${priceId}`);
          message.success('Đã xóa giá');
          if (currentManu?.id) {
              loadPrices(currentManu.id);
          }
      } catch (e) {
          message.error('Lỗi xóa giá');
      }
  };

  const openEditRouting = (item: any) => {
      setEditRouting(item);
      setEditPrice(Number(item.cost ?? item.price) || null);
      setEditRange([
          item.valid_from ? dayjs(String(item.valid_from).slice(0, 10)) : null,
          item.valid_to ? dayjs(String(item.valid_to).slice(0, 10)) : null,
      ]);
  };

  const handleSaveRouting = async () => {
      if (!canUpdate || !editRouting || !currentManu?.id) return;
      if (!Number.isFinite(Number(editPrice)) || Number(editPrice) <= 0) return message.warning('Nhập giá lớn hơn 0');
      setEditSaving(true);
      try {
          await api.patch(`/suppliers/${currentManu.id}/routings/${editRouting.id}`, {
              price: Number(editPrice),
              validFrom: editRange?.[0] ? editRange[0].format('YYYY-MM-DD') : null,
              validTo: editRange?.[1] ? editRange[1].format('YYYY-MM-DD') : null,
          });
          message.success('Đã cập nhật giá công đoạn');
          setEditRouting(null);
          loadPrices(currentManu.id);
      } catch (e: any) {
          if (e?.response?.status !== 403) message.error(extractSupplierPriceErrorMessage(e)); // 403 đã có thông báo từ api interceptor
      } finally {
          setEditSaving(false);
      }
  };

  const handleRemoveRouting = async (item: any) => {
      if (!canUpdate || !currentManu?.id) return;
      try {
          await api.delete(`/suppliers/${currentManu.id}/routings/${item.id}`);
          message.success('Đã gỡ xưởng khỏi công đoạn');
          loadPrices(currentManu.id);
      } catch (e: any) {
          if (e?.response?.status !== 403) message.error(extractSupplierPriceErrorMessage(e)); // 403 đã có thông báo từ api interceptor
      }
  };

  // --- FIX: RENDER TABLE AN TOÀN HƠN ---
  const renderPriceTable = (type: 'MATERIAL' | 'PROCESS') => {
      if (type === 'PROCESS') {
          return (
              <div>
                  <Alert
                    type="info"
                    showIcon
                    message="Giá gia công lưu theo định tuyến sản phẩm. Có thể sửa giá, thời hạn hoặc gỡ xưởng ngay tại từng dòng."
                    style={{ marginBottom: 12 }}
                  />
                  <List
                    bordered
                    dataSource={routingPrices}
                    renderItem={(item: any) => {
                        const matchedProcess = processes.find((p: any) => p.value === item.process_id);
                        const processLabel = item.process?.name || matchedProcess?.label || item.step_name || (item.process_id ? `Công đoạn #${item.process_id}` : 'Công đoạn');
                        const costText = formatCurrencyValue(item.cost ?? item.price);
                        const validity = getRoutingPriceValidity(item.valid_from, item.valid_to);
                        const validityTag = routingValidityTag(validity);
                        const rowActions = canUpdate
                            ? [
                                <Button key="edit" type="link" size="small" icon={<EditOutlined />} onClick={() => openEditRouting(item)}>Sửa</Button>,
                                <Popconfirm key="remove" title="Gỡ xưởng khỏi công đoạn này của sản phẩm?" description="Công đoạn vẫn nằm trong quy trình sản phẩm, chỉ bỏ xưởng và giá." okText="Gỡ" cancelText="Hủy" onConfirm={() => handleRemoveRouting(item)}>
                                    <Button type="link" size="small" danger icon={<DeleteOutlined />}>Xóa</Button>
                                </Popconfirm>,
                              ]
                            : undefined;

                        return (
                          <List.Item actions={rowActions}>
                            <List.Item.Meta
                              title={
                                <div>
                                    <ExperimentOutlined /> <span style={{fontWeight:'bold'}}>{processLabel}</span>
                                    <div style={{color:'#666', fontSize:12}}>
                                        <TagsOutlined/> Áp dụng: {item.product ? (item.product.sku || item.product.name) : <span style={{color:'orange'}}>Chung (Tất cả SP)</span>}
                                    </div>
                                </div>
                              }
                              description={
                                item.step_order != null
                                  ? <Tag>Bước {item.step_order}</Tag>
                                  : <span style={{fontSize:12,color:'#888'}}>Định tuyến sản phẩm</span>
                              }
                            />
                            <div style={{marginRight: 16, fontSize: 12, color: '#666'}}>
                                <CalendarOutlined /> {formatRoutingValidityText(item.valid_from, item.valid_to)}{' '}
                                {validityTag && <Tag color={validityTag.color}>{validityTag.label}</Tag>}
                            </div>
                            <div style={{fontWeight: 'bold', color: '#272F72', fontSize: 16}}>
                                {costText}
                            </div>
                          </List.Item>
                        );
                    }}
                  />
              </div>
          );
      }

      const materialPrices = priceList.filter((p: any) => Boolean(p.material_id));

      return (
          <List
            bordered
            dataSource={materialPrices}
            renderItem={(item: any) => {
                const titleNode = item.material
                    ? <span><AppstoreOutlined /> {item.material.name} ({item.material.code})</span>
                    : <span style={{color:'red'}}><WarningOutlined/> Dữ liệu lỗi (ID: {item.material_id})</span>;
                const priceText = formatCurrencyValue(item.price);
                const itemActions = canDeleteMaterialPrice
                    ? [<Popconfirm key="delete" title="Xóa?" onConfirm={()=>handleRemovePrice(item.id)}><a style={{color:'red'}}>Xóa</a></Popconfirm>]
                    : undefined;

                return (
                  <List.Item actions={itemActions}>
                    <List.Item.Meta
                      title={titleNode}
                      description={
                          <div>
                              {item.valid_from ? 
                                <Tag icon={<CalendarOutlined />} color="blue">
                                    {dayjs(item.valid_from).format('DD/MM/YY')} - {item.valid_to ? dayjs(item.valid_to).format('DD/MM/YY') : '∞'}
                                </Tag> 
                                : <span style={{fontSize:12,color:'#ccc'}}>Không thời hạn</span>
                              }
                              {item.is_preferred && <Tag color="green">Hiện tại</Tag>}
                          </div>
                      }
                    />
                    <div style={{fontWeight: 'bold', color: '#272F72', fontSize: 16}}>
                        {priceText}
                    </div>
                  </List.Item>
                );
            }}
          />
      );
  };

  const columns = [
      { title: 'Mã', dataIndex: 'code', width: 100, render: (t:any) => <b>{t}</b> },
      { title: 'Đơn Vị', dataIndex: 'name', render: (t:any, r:any) => <div><ScissorOutlined style={{color:'#fa8c16'}}/> <b>{t}</b><br/><small>{r.address}</small></div> },
      { title: 'Pháp Nhân', dataIndex: 'legal_name', render: (t:any) => t ? <span style={{fontSize:12}}><BankOutlined /> {t}</span> : '-' },
      { title: 'Loại hình', dataIndex: 'type', align: 'center' as const, width: 100, render: (t:any) => t==='MIX' ? <Tag color="purple">Đa năng</Tag> : <Tag color="orange">Gia công</Tag> },
      { 
          title: '', key: 'act', align: 'right' as const, width: 120,
          render: (_:any, r:any) => (
              <Space>
                  <Button icon={<DollarOutlined />} size="small" onClick={()=>openPriceList(r)} type="primary" ghost>Giá</Button>
                  {canUpdate && <Button icon={<EditOutlined />} size="small" onClick={()=>{setEditingItem(r); form.setFieldsValue(r); setIsModalOpen(true)}} />}
                  {canDelete && <Popconfirm title="Xóa?" onConfirm={()=>handleDelete(r.id)}><Button icon={<DeleteOutlined />} size="small" danger /></Popconfirm>}
              </Space>
          )
      }
  ];

  return (
    <div>
        <Card title="Quản Lý Nhà Gia Công & Xưởng Phụ" extra={<Space>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => fetchData()}>Làm mới</Button>
            {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={()=>{setEditingItem(null); form.resetFields(); setIsModalOpen(true)}}>Thêm Xưởng</Button>}
        </Space>}>
            <Table dataSource={data} columns={columns} rowKey="id" loading={loading} />
        </Card>

        {/* MODAL EDIT */}
        <Modal title={editingItem ? "Sửa" : "Thêm"} open={isModalOpen && (editingItem ? canUpdate : canCreate)} onCancel={()=>setIsModalOpen(false)} onOk={()=>form.submit()} width={700}>
            <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ type: 'PROCESSING' }}>
                <Row gutter={16}><Col span={8}><Form.Item name="code" label="Mã" rules={[{required:true}]}><Input /></Form.Item></Col><Col span={16}><Form.Item name="name" label="Tên" rules={[{required:true}]}><Input /></Form.Item></Col></Row>
                <Form.Item name="type" label="Loại Hình"><Select><Option value="PROCESSING">Chuyên Gia Công</Option><Option value="MIX">Hỗn Hợp (Vừa bán NPL)</Option></Select></Form.Item>
                <Divider />
                <Form.Item name="legal_name" label="Tên Pháp Nhân VAT"><Input prefix={<BankOutlined />} /></Form.Item>
                <Row gutter={16}><Col span={12}><Form.Item name="tax_code" label="MST"><Input /></Form.Item></Col><Col span={12}><Form.Item name="address" label="Địa Chỉ"><Input /></Form.Item></Col></Row>
            </Form>
        </Modal>

        <Modal
            title="Sửa giá công đoạn"
            open={Boolean(editRouting) && canUpdate}
            onCancel={() => setEditRouting(null)}
            onOk={handleSaveRouting}
            okText="Lưu"
            cancelText="Hủy"
            confirmLoading={editSaving}
            destroyOnClose
        >
            <div style={{marginBottom: 8, fontWeight: 'bold'}}>
                {editRouting?.process?.name || editRouting?.step_name || 'Công đoạn'}
                {editRouting?.product ? ` - ${editRouting.product.sku || editRouting.product.name}` : ''}
            </div>
            <div style={{marginBottom: 8}}>
                <InputNumber style={{width:'100%'}} placeholder="Giá" value={editPrice} onChange={(v:any)=>setEditPrice(v ?? null)} formatter={v=>`${v ?? ''}`.replace(/\B(?=(\d{3})+(?!\d))/g,',')} parser={parseVndInput as any} addonAfter="₫" />
            </div>
            <div><span style={{fontSize:12, color:'#666'}}>Thời hạn (Tùy chọn):</span> <RangePicker style={{width:'100%'}} value={editRange} onChange={setEditRange} allowEmpty={[true, true]} /></div>
        </Modal>

        {/* DRAWER CHI TIẾT NHÀ GIA CÔNG */}
        <Drawer title={`Chi tiết Nhà Gia Công: ${currentManu?.name}`} width={800} open={priceDrawerOpen} onClose={()=>setPriceDrawerOpen(false)}>
            {pricesLoadFailed && currentManu?.id && (
                <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Không tải được bảng giá của nhà gia công này"
                    action={<Button size="small" icon={<ReloadOutlined />} onClick={() => loadPrices(currentManu.id)}>Thử lại</Button>}
                />
            )}
            <Tabs activeKey={activePriceTab} onChange={(key) => { setActivePriceTab(key); setSelItemId(null); setSelProductId(null); }} items={[
                { 
                    key: 'PROCESS', label: 'Giá Gia Công', icon: <ExperimentOutlined />,
                    children: (
                        <div>
                            {processError && <p>{processError}</p>}
                            {(!canViewProcesses || !processError) && <div style={{background: '#f6ffed', padding: 10, marginBottom: 15, borderRadius: 6}}>
                                <Select showSearch placeholder="1. Chọn công đoạn (May, Ủi...)" style={{width:'100%', marginBottom:8}} options={processes} value={selItemId} onChange={setSelItemId}
                                    filterOption={canViewProcesses ? undefined : false}
                                    onSearch={canViewProcesses ? undefined : setProcessSearch} />
                                {canViewProcesses && <>
                                    <Select showSearch placeholder="2. Chọn Sản phẩm áp dụng (SKU)" style={{width:'100%', marginBottom:8}} options={products} value={selProductId} onChange={setSelProductId} filterOption={(input, option:any) => (option?.label ?? '').toLowerCase().includes(input.toLowerCase())} />
                                    <div style={{marginBottom: 8}}><span style={{fontSize:12, color:'#666'}}>Thời hạn (Tùy chọn):</span> <RangePicker style={{width:'100%'}} value={dateRange} onChange={setDateRange} /></div>
                                    <Row gutter={8}><Col span={12}><InputNumber style={{width:'100%'}} placeholder="Giá" value={inputPrice} onChange={(v:any)=>setInputPrice(v ?? null)} formatter={v=>`${v ?? ''}`.replace(/\B(?=(\d{3})+(?!\d))/g,',')} parser={parseVndInput as any} addonAfter="₫" /></Col><Col span={12}>{canCreate && <Button type="primary" block loading={savingPrice} onClick={handleAddPrice}>Lưu Giá</Button>}</Col></Row>
                                </>}
                            </div>}
                            {renderPriceTable('PROCESS')}
                        </div>
                    )
                },
                ...(currentManu?.type === 'MIX' ? [{
                    key: 'MATERIAL', label: 'Giá Nguyên Liệu', icon: <AppstoreOutlined />,
                    children: (
                        <div>
                            <div style={{background: '#e6f7ff', padding: 10, marginBottom: 15, borderRadius: 6}}>
                                <Select showSearch placeholder="Chọn NPL..." style={{width:'100%', marginBottom:8}} options={materials} value={selItemId} onChange={setSelItemId} />
                                <div style={{marginBottom: 8}}><span style={{fontSize:12, color:'#666'}}>Thời hạn (Tùy chọn):</span> <RangePicker style={{width:'100%'}} value={dateRange} onChange={setDateRange} /></div>
                                <Row gutter={8}><Col span={12}><InputNumber style={{width:'100%'}} placeholder="Giá" value={inputPrice} onChange={(v:any)=>setInputPrice(v ?? null)} formatter={v=>`${v ?? ''}`.replace(/\B(?=(\d{3})+(?!\d))/g,',')} parser={parseVndInput as any} /></Col><Col span={12}>{canCreate && <Button type="primary" block loading={savingPrice} onClick={handleAddPrice}>Lưu</Button>}</Col></Row>
                            </div>
                            {renderPriceTable('MATERIAL')}
                        </div>
                    )
                }] : []),
                {
                    key: 'STOCK', label: 'Tồn Kho NPL', icon: <AppstoreOutlined />,
                    children: (
                        <div>
                            <div style={{marginBottom: 16}}>
                                <b>Lọc lịch sử giao dịch: </b>
                                <RangePicker 
                                    value={stockDateRange} 
                                    onChange={(dates) => {
                                        setStockDateRange(dates);
                                        loadSupplierStocks(currentManu.id, dates);
                                    }} 
                                />
                            </div>
                            {transactionsTruncated && (
                                <Alert
                                    type="info"
                                    showIcon
                                    message="Chỉ hiển thị 500 giao dịch gần nhất trong khoảng đang xem — thu hẹp khoảng ngày để xem các giao dịch cũ hơn"
                                    style={{ marginBottom: 12 }}
                                />
                            )}

                            <Tabs items={[
                                {
                                    key: 'BALANCE', label: 'Số dư hiện tại',
                                    children: (
                                        <Table 
                                            size="small"
                                            dataSource={supplierStocks} 
                                            rowKey="id"
                                            pagination={false}
                                            columns={[
                                                { title: 'Mã NPL', dataIndex: ['material', 'code'] },
                                                { title: 'Tên NPL', dataIndex: ['material', 'name'] },
                                                { title: 'Tồn kho (Live)', dataIndex: 'quantity', align: 'right', render: v => <b style={{color:'#272F72'}}>{Number(v).toLocaleString()}</b> }
                                            ]}
                                        />
                                    )
                                },
                                {
                                    key: 'HISTORY', label: 'Lịch sử giao dịch',
                                    children: (
                                        <Table 
                                            size="small"
                                            dataSource={supplierTransactions} 
                                            rowKey="id"
                                            columns={[
                                                { title: 'Thời gian', dataIndex: 'created_at', render: v => formatVnDateTime(v) },
                                                { title: 'Mã NPL', dataIndex: ['material', 'code'] },
                                                { title: 'Giao dịch', dataIndex: 'type', render: v => {
                                                    if (v === 'RECEIVE_NPL') return <Tag color="green">Nhận NPL</Tag>;
                                                    if (v === 'CONSUME_NPL') return <Tag color="orange">Khấu trừ BOM</Tag>;
                                                    return <Tag>{v}</Tag>;
                                                }},
                                                { title: 'Số lượng', dataIndex: 'quantity', align: 'right', render: v => {
                                                    const num = Number(v);
                                                    return <span style={{color: num > 0 ? 'green' : 'red', fontWeight:'bold'}}>{num > 0 ? '+' : ''}{num.toLocaleString()}</span>;
                                                }},
                                                { title: 'Tồn sau GD', dataIndex: 'balance_after', align: 'right', render: v => <b>{Number(v).toLocaleString()}</b> },
                                                { title: 'Tham chiếu', dataIndex: 'reference_code' },
                                                { title: 'Ghi chú', dataIndex: 'note' }
                                            ]}
                                        />
                                    )
                                }
                            ]} />
                        </div>
                    )
                }
            ]} />
        </Drawer>
    </div>
  );
};

export default ManufacturersPage;
