import type { ReactNode } from 'react';

export function DetailLayout({
  children,
  timeline,
  aside,
  asideFirstOnMobile = false,
}: {
  children: ReactNode;
  timeline?: ReactNode;
  aside: ReactNode;
  asideFirstOnMobile?: boolean;
}) {
  const main = <div key="main" className="detail-layout-main min-w-0 space-y-6">{children}{timeline}</div>;
  const sidebar = <aside key="sidebar" className="detail-layout-aside min-w-0 space-y-6" aria-label="แผงควบคุมและข้อมูลประกอบ">{aside}</aside>;
  return (
    <div className="detail-layout-container min-w-0">
      <div className={`detail-layout${asideFirstOnMobile ? ' detail-layout-aside-first' : ''}`}>
        {asideFirstOnMobile ? <>{sidebar}{main}</> : <>{main}{sidebar}</>}
      </div>
    </div>
  );
}
