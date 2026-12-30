export interface OptionsState {
  loading?: boolean;
  error?: boolean | string | null;
}

interface Props extends OptionsState {
  hasOptions: boolean;
  label: string;
  to: string;
  linkText?: string;
  secondaryLink?: { to: string; text: string };
}

export default function EmptyOptionsHint({ loading, error, hasOptions, label, to, linkText, secondaryLink }: Props) {
  if (loading) return <>Đang tải...</>;
  if (error) return <>{typeof error === 'string' ? error : 'Không tải được danh sách ' + label + '.'}</>;
  if (hasOptions) return <>Không tìm thấy kết quả phù hợp</>;

  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener" onMouseDown={event => event.preventDefault()}>
      {text}
    </a>
  );

  return (
    <div style={{ padding: 8, textAlign: 'center' }}>
      <div>Chưa có {label}.</div>
      {link(to, linkText ?? 'Thêm ' + label)}
      {secondaryLink && <div>{link(secondaryLink.to, secondaryLink.text)}</div>}
      <div style={{ fontSize: 12, color: '#64748b' }}>Tạo xong, tải lại trang này để chọn.</div>
    </div>
  );
}
