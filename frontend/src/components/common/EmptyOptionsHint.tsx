export interface OptionsState {
  loading?: boolean;
  error?: boolean | string | null;
}

interface Props extends OptionsState {
  hasOptions: boolean;
  label: string;
  to?: string;
  onReload?: () => void;
  linkText?: string;
  secondaryLink?: { to: string; text: string };
}

export default function EmptyOptionsHint({ loading, error, hasOptions, label, to, linkText, secondaryLink, onReload }: Props) {
  if (loading) return <>Đang tải...</>;
  const reload = onReload && (
    <button type="button" style={{ margin: 4, padding: '4px 12px', minHeight: 36, cursor: 'pointer', background: '#fff', color: 'inherit', font: 'inherit', border: '1px solid #d9d9d9', borderRadius: 6 }}
      onMouseDown={event => event.preventDefault()} onClick={onReload}>
      {error ? 'Thử lại' : 'Tải lại'}
    </button>
  );
  if (error) return <>{typeof error === 'string' ? error : 'Không tải được danh sách ' + label + '.'}{reload}</>;
  if (hasOptions) return <>Không tìm thấy kết quả phù hợp</>;

  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener" onMouseDown={event => event.preventDefault()}>
      {text}
    </a>
  );

  return (
    <div style={{ padding: 8, textAlign: 'center' }}>
      <div>Chưa có {label}.</div>
      {to ? link(to, linkText ?? 'Thêm ' + label) : 'Nhờ người có quyền tạo ' + label + ' rồi tải lại.'}
      {secondaryLink && <div>{link(secondaryLink.to, secondaryLink.text)}</div>}
      {reload ?? <div style={{ fontSize: 12, color: '#64748b' }}>Tạo xong, tải lại trang này để chọn.</div>}
    </div>
  );
}
