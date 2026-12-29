import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as labels from '../../utils/projectLabels.ts';
import * as listFilters from '../../utils/projectListFilters.ts';
import * as projectProgress from '../../utils/projectProgress.ts';
import * as brand from '../../theme/brand.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

async function loadProjectsPage(api: any) {
    const source = await readFile(new URL('../ProjectsPage.tsx', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

    const Input: any = ({ value, onChange, placeholder, allowClear, 'aria-label': ariaLabel }: any) =>
        h('div', { 'data-allow-clear': allowClear ? 'true' : 'false' },
            h('input', {
                value: value ?? '',
                placeholder,
                'aria-label': ariaLabel,
                onChange: (e: any) => onChange?.({ target: { value: e.target.value } }),
            }),
        );
    Input.TextArea = () => null;

    const Select: any = ({ value, onChange, 'aria-label': ariaLabel, children }: any) =>
        h('select', {
            value: value ?? '',
            'aria-label': ariaLabel,
            onChange: (e: any) => onChange?.(e.target.value),
        }, children);
    Select.Option = ({ value, children }: any) => h('option', { value }, children);

    const Radio: any = () => null;
    Radio.Group = ({ value, onChange, children }: any) =>
        h('div', { role: 'radiogroup', 'data-value': value },
            React.Children.map(children, (child: any) =>
                React.cloneElement(child, {
                    onClick: () => onChange?.({ target: { value: child.props.value } }),
                }),
            ),
        );
    Radio.Button = ({ children, onClick, 'aria-label': ariaLabel }: any) =>
        h('button', { type: 'button', onClick, 'aria-label': ariaLabel }, children);

    const Table = ({ dataSource, columns, locale }: any) => {
        if (!dataSource || dataSource.length === 0) {
            return h('div', { 'data-empty': 'table' }, locale?.emptyText || 'No data');
        }
        return h('table', null,
            h('thead', null,
                h('tr', null, columns.map((c: any, idx: number) =>
                    h('th', { key: c.key || c.dataIndex || idx, 'data-ellipsis': c.ellipsis ? 'true' : 'false' }, c.title),
                )),
            ),
            h('tbody', null, dataSource.map((row: any) =>
                h('tr', { key: row.id }, columns.map((c: any, idx: number) => {
                    const val = c.dataIndex ? row[c.dataIndex] : row;
                    return h('td', { key: c.key || c.dataIndex || idx }, c.render ? c.render(val, row) : val);
                })),
            )),
        );
    };

    const List: any = ({ dataSource, renderItem, locale }: any) => {
        if (!dataSource || dataSource.length === 0) {
            return h('div', { 'data-empty': 'list' }, locale?.emptyText || 'No data');
        }
        return h('div', null, dataSource.map((item: any) => h('div', { key: item.id }, renderItem(item))));
    };
    List.Item = Box;

    const Form: any = ({ children }: any) => h('form', null, children);
    Form.Item = Box;
    Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, submit() {} }];

    const Avatar: any = Box;
    Avatar.Group = Box;

    const Menu: any = Box;
    Menu.Item = Box;
    Menu.Divider = () => null;

    const antd = {
        Card: Box,
        Table,
        Button: ({ children, onClick, 'aria-pressed': ariaPressed, ...rest }: any) =>
            h('button', { type: 'button', onClick, 'aria-pressed': ariaPressed, style: rest.style }, children),
        Tag: ({ children }: any) => h('span', null, children),
        Modal: ({ open, children }: any) => (open ? h('div', null, children) : null),
        Form,
        Input,
        InputNumber: () => null,
        Select,
        DatePicker: () => null,
        message: { success() {}, error() {} },
        Row: Box,
        Col: Box,
        Progress: ({ percent }: any) => h('div', { 'data-progress': String(percent) }),
        List,
        Avatar,
        Tooltip: ({ title, children }: any) => h('span', { title: String(title ?? '') }, children),
        Space: Box,
        Radio,
        Typography: {
            Title: ({ children }: any) => h('div', null, children),
            Text: ({ children, style }: any) => h('span', { style }, children),
        },
        Dropdown: ({ children }: any) => h('div', null, children),
        Menu,
    };

    const icons = new Proxy({}, { get: () => () => null });
    const modules: Record<string, unknown> = {
        react: React,
        antd,
        '@ant-design/icons': icons,
        'react-router-dom': { useNavigate: () => () => {}, useSearchParams: () => {
            const [params, setParams] = React.useState(() => new URLSearchParams());
            return [params, (next: URLSearchParams) => setParams(new URLSearchParams(next))];
        } },
        '../utils/projectLabels': labels,
        '../utils/projectListFilters': listFilters,
        '../utils/projectProgress': projectProgress,
        '../theme/brand': brand,
        '../utils/api': { default: api, __esModule: true },
        dayjs,
        '../hooks/useMobile': { default: () => false, __esModule: true },
        '../hooks/usePermission': {
            default: () => ({ canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: false }),
            __esModule: true,
        },
        '../components/projects/ProjectsDashboard': { default: () => null, __esModule: true },
    };

    const compiled: any = { exports: {} };
    new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
        return modules[id];
    });
    return compiled.exports.default as React.ComponentType;
}

test('ProjectsPage: tìm kiếm, lối tắt trễ/sắp hạn bấm bật-tắt, bảng gọn và trạng thái trống khi lọc', async () => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
    const g = globalThis as any;
    const prev = { window: g.window, document: g.document, act: g.IS_REACT_ACT_ENVIRONMENT };
    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    try {
        const yesterday = dayjs().subtract(1, 'day').toISOString();
        const in3Days = dayjs().add(3, 'day').toISOString();
        const in20Days = dayjs().add(20, 'day').toISOString();

        const sampleProjects = [
            {
                id: 1,
                title: 'Dự án Demo Alpha rất dài để kiểm tra cắt dòng và tooltip',
                status: 'ACTIVE',
                project_type: 'GENERAL',
                start_date: null,
                end_date: yesterday,
                manager: { full_name: 'Nguyễn Demo A' },
                tasks: [{ status: 'DONE' }, { status: 'TODO' }],
            },
            {
                id: 2,
                title: 'Dự án Demo Beta',
                status: 'PLANNING',
                project_type: 'SO_PROJECT',
                start_date: null,
                end_date: in3Days,
                manager: null,
                tasks: [],
            },
            {
                id: 3,
                title: 'Dự án Demo Gamma',
                status: 'ACTIVE',
                project_type: 'GENERAL',
                start_date: null,
                end_date: in20Days,
                manager: null,
                tasks: [{ status: 'DONE' }],
            },
            {
                id: 4,
                title: 'Dự án Demo Không hạn',
                status: 'ACTIVE',
                project_type: 'GENERAL',
                start_date: null,
                end_date: null,
                manager: null,
                tasks: [],
            },
            {
                id: 5,
                title: 'Dự án Demo Đã hoàn thành',
                status: 'COMPLETED',
                project_type: 'GENERAL',
                start_date: null,
                end_date: null,
                manager: null,
                tasks: [{ status: 'DONE' }, { status: 'TODO' }],
            },
        ];

        const api = {
            get: async (url: string) => {
                if (url === '/projects') return { data: sampleProjects };
                return { data: [] };
            },
        };

        const ProjectsPage = await loadProjectsPage(api);
        const root = createRoot(dom.window.document.getElementById('root')!);
        await act(async () => {
            root.render(h(ProjectsPage));
        });
        await act(async () => {});

        const doc = dom.window.document;
        const buttons = [...doc.querySelectorAll('button')];

        // Kiểm tra số lượng thật trên dải lối tắt
        const allBtn = buttons.find((b) => (b.textContent || '').includes('Tất cả'));
        const overdueBtn = buttons.find((b) => (b.textContent || '').includes('Trễ hạn'));
        const dueSoonBtn = buttons.find((b) => (b.textContent || '').includes('Sắp đến hạn'));
        assert.ok(allBtn?.textContent?.includes('(5)'));
        assert.ok(overdueBtn?.textContent?.includes('(1)'));
        assert.ok(dueSoonBtn?.textContent?.includes('(1)'));

        // Chuyển sang chế độ bảng để kiểm tra cột và ô trống
        const listBtn = doc.querySelector('button[aria-label="Chế độ bảng"]')!;
        assert.ok(listBtn);
        await act(async () => {
            listBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });

        const headers = [...doc.querySelectorAll('th')].map((th) => th.textContent);
        assert.deepEqual(headers, ['Tên dự án', 'Người quản lý', 'Trạng thái', 'Thời gian thực hiện', 'Tiến độ', '']);
        const firstTh = doc.querySelector('th');
        assert.equal(firstTh?.getAttribute('data-ellipsis'), 'true');
        assert.ok((doc.body.textContent || '').includes('50%'));
        assert.ok((doc.body.textContent || '').includes('100%'));
        assert.ok((doc.body.textContent || '').includes('Chưa có công việc'));
        assert.ok((doc.body.textContent || '').includes('—'));

        // Bấm "Trễ hạn" -> lọc chỉ còn 1 dòng; bấm lại -> bỏ lọc còn 5 dòng
        await act(async () => {
            overdueBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        assert.equal(doc.querySelectorAll('tbody tr').length, 1);
        assert.ok((doc.querySelector('tbody')?.textContent || '').includes('Dự án Demo Alpha'));

        await act(async () => {
            overdueBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        assert.equal(doc.querySelectorAll('tbody tr').length, 5);

        // Tìm theo tên không khớp -> hiện trạng thái trống khi đang lọc
        const searchInput = doc.querySelector('input[aria-label="Tìm dự án"]') as HTMLInputElement;
        assert.ok(searchInput);
        await act(async () => {
            searchInput.value = 'không tồn tại';
            searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            searchInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });
        // React onChange in jsdom listens on input/change; ensure filtered empty text appears if triggered via React
        const reactPropsKey = Object.keys(searchInput).find((k) => k.startsWith('__reactProps'));
        if (reactPropsKey) {
            await act(async () => {
                (searchInput as any)[reactPropsKey].onChange({ target: { value: 'không tồn tại' } });
            });
        }
        assert.ok((doc.body.textContent || '').includes('Không có dự án khớp bộ lọc'));

        await act(async () => { root.unmount(); });
    } finally {
        dom.window.close();
        g.window = prev.window;
        g.document = prev.document;
        g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    }
});
