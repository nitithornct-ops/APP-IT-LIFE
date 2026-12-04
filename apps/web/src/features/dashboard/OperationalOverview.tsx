import { AlertTriangle, ArrowRight, BarChart3, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { DetailLink as Link } from '../../components/ui/DetailLink';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { DashboardBreakdown, DashboardCard } from '../../types/dashboard';
import './operational-overview.css';

function needsAttention(card: DashboardCard) {
  return card.overdue > 0 || card.warning > 0 || card.truncated;
}

export function OperationalOverview({ cards, breakdowns, freshness, linkTo }: {
  cards: DashboardCard[];
  breakdowns: DashboardBreakdown[];
  freshness: ReactNode;
  linkTo: (path: string) => string;
}) {
  const attention = cards.filter(needsAttention).sort((a, b) => b.overdue - a.overdue || b.warning - a.warning);
  const normal = cards.filter(card => !needsAttention(card));

  return <div className="operational-overview" data-testid="operational-overview">
    <Card className="control-health" aria-labelledby="control-health-title">
      <header className="operational-heading">
        <span className="operational-heading-icon"><ShieldCheck aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="control-health-title">สุขภาพงานควบคุมเชิงปฏิบัติการ</h2>
          <p>{cards.length.toLocaleString('th-TH')} โมดูล · ตามสิทธิ์ของบัญชี</p>
        </div>
      </header>
      {cards.length > 0 ? <div className="control-health-body">
        {attention.length > 0 ? <section aria-labelledby="control-attention-title">
          <h3 id="control-attention-title" className="control-group-label">
            <span className="control-status-dot control-status-dot-warning" aria-hidden="true" />
            ต้องติดตาม <span>{attention.length.toLocaleString('th-TH')} โมดูล</span>
          </h3>
          <div className="control-attention-list">
            {attention.map(card => <Link
              key={card.key}
              to={linkTo(card.path)}
              className="control-attention-item"
              data-severity={card.overdue > 0 ? 'danger' : 'warning'}
            >
              <AlertTriangle className="control-alert-icon" aria-hidden="true" />
              <span className="control-attention-copy">
                <span className="control-module-name">{card.label}</span>
                <span className="control-module-total">ทั้งหมด {card.total.toLocaleString('th-TH')} รายการ</span>
              </span>
              <span className="control-alert-status">
                {card.overdue > 0 && <StatusBadge display={{ label: `เกินกำหนด ${card.overdue.toLocaleString('th-TH')}`, tone: 'danger' }} />}
                {card.warning > 0 && <StatusBadge display={{ label: `ใกล้กำหนด ${card.warning.toLocaleString('th-TH')}`, tone: 'warning' }} />}
                {card.truncated && <span className="control-sample-note">ประเมินจาก {card.scanned.toLocaleString('th-TH')} รายการล่าสุด</span>}
              </span>
              <ArrowRight className="control-link-arrow" aria-hidden="true" />
            </Link>)}
          </div>
        </section> : <p className="control-all-clear"><CheckCircle2 aria-hidden="true" />ทุกโมดูลอยู่ในสถานะปกติ</p>}

        {normal.length > 0 && <section aria-labelledby="control-normal-title">
          <h3 id="control-normal-title" className="control-group-label">
            <span className="control-status-dot" aria-hidden="true" />
            ปกติ <span>{normal.length.toLocaleString('th-TH')} โมดูล</span>
          </h3>
          <div className="control-normal-list">
            {normal.map(card => <Link
              key={card.key}
              to={linkTo(card.path)}
              className="control-normal-item"
              aria-label={`${card.label} ทั้งหมด ${card.total.toLocaleString('th-TH')} รายการ · ปกติ`}
            >
              <span className="control-module-name">{card.label}</span>
              <span className="control-normal-total" aria-hidden="true">{card.total.toLocaleString('th-TH')}</span>
              <ArrowRight className="control-link-arrow" aria-hidden="true" />
            </Link>)}
          </div>
        </section>}
      </div> : <div className="control-health-body">
        <EmptyState icon={<ShieldCheck className="h-8 w-8" />} title="ไม่มีข้อมูลควบคุม" message="บัญชีนี้ยังไม่มีแหล่งข้อมูลที่เข้าถึงได้" action={null} />
      </div>}
      <footer className="operational-freshness">{freshness}</footer>
    </Card>

    <Card className="work-breakdowns" aria-labelledby="work-breakdowns-title">
      <header className="operational-heading">
        <span className="operational-heading-icon"><BarChart3 aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 id="work-breakdowns-title">สัดส่วนงานสำคัญ</h2>
          <p>สูงสุด 6 อันดับต่อกลุ่ม</p>
        </div>
      </header>
      <div className="work-breakdown-body">
        {breakdowns.length > 0 ? breakdowns.map(breakdown => {
          const total = breakdown.items.reduce((sum, item) => sum + item.value, 0);
          return <section className="work-breakdown-group" key={breakdown.key} aria-labelledby={`breakdown-${breakdown.key}`}>
            <div className="work-breakdown-heading">
              <h3 id={`breakdown-${breakdown.key}`}>{breakdown.label}</h3>
              <span>{total.toLocaleString('th-TH')} รายการ</span>
            </div>
            {total > 0 ? <div className="work-breakdown-items">
              {breakdown.items.slice(0, 6).map(item => {
                const percent = Math.min(100, Math.max(0, Math.round(item.value / total * 100)));
                return <div className="work-breakdown-item" key={item.label}>
                  <div className="work-breakdown-values">
                    <span>{item.label}</span>
                    <span><strong>{item.value.toLocaleString('th-TH')}</strong><span className="work-breakdown-percent">{percent}%</span></span>
                  </div>
                  <div className="work-breakdown-track" role="progressbar" aria-label={item.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${item.value.toLocaleString('th-TH')} รายการ จาก ${total.toLocaleString('th-TH')} รายการ`}>
                    <span style={{ width: `${item.value / total * 100}%` }} />
                  </div>
                </div>;
              })}
            </div> : <p className="work-breakdown-empty"><CheckCircle2 aria-hidden="true" />ไม่มีรายการในกลุ่มนี้</p>}
          </section>;
        }) : <p className="work-breakdown-empty">ยังไม่มีข้อมูลสัดส่วนงาน</p>}
      </div>
    </Card>
  </div>;
}
