import { describe, expect, it } from 'vitest';
import { refreshTicketFormAttachmentLinks, refreshTicketFormSignatureSlots, renderTicketFormTemplate, ticketFormFlow, ticketFormValues } from '../src/services/ticketFormDocument';

describe('Ticket Form Studio document', () => {
  it('binds imported manual fields and source priority without inventing sign-off evidence', () => {
    const values = ticketFormValues({ ticket_no: 'TCK-001', priority: 'สูง', requester_name_snapshot: 'Requester' }, {
      form_data: { requester_name: 'override', severity_high: true, target_completion_days: 4, credit_note: 'Manual note', unsafe: { nested: true } },
      vendor_response: { creditType: 'none', slaCategory: 'Minor Case' },
    });
    expect(values).toMatchObject({ ticket_no: 'TCK-001', requester_name: 'Requester', severity_high: true, target_completion_days: 4, credit_note: 'Manual note', priority_high: true, priority_medium: false, priority_low: false, sla_minor: true, sla_emergency: false, credit_none: true, credit_manday: false });
    expect(values).not.toHaveProperty('requester_tested');
    expect(values).not.toHaveProperty('signature_approver');
    expect(values).not.toHaveProperty('unsafe');
  });
  it('links image attachments safely and refreshes saved links', () => {
    const assets = { imageAttachments: [
      { name: '<ภาพ>.png', url: 'https://signed.test/image.png?a=1&b=2' },
      { name: 'bad.png', url: 'javascript:alert(1)' },
    ] };
    const html = renderTicketFormTemplate('<p>{{image_attachments}}</p>', {}, null, assets);
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('&lt;ภาพ&gt;.png');
    expect(html).toContain('a=1&amp;b=2');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<img');
    expect(refreshTicketFormAttachmentLinks('<span data-field="image_attachments"><a href="https://expired.test">old</a></span>', assets)).toContain('https://signed.test');
    expect(renderTicketFormTemplate('{{image_attachments}}', {})).toBe('<span data-field="image_attachments"></span>');
    expect(renderTicketFormTemplate('<p>☐ Screenshot</p>', {}, null, assets)).toContain('เปิดรูปภาพ 1');
  });
  it('fills the five-section template from Ticket and Vendor data without leaking HTML', () => {
    const html = renderTicketFormTemplate(
      '<h1>{{ticket_no}}</h1><p>{{requester_name}}</p><p>{{root_cause}}</p><p>{{it_signature}}</p><p>{{vendor_signature}}</p>',
      {
        ticket_no: 'TCK-001', requester_name_snapshot: '<script>สมชาย</script>',
        root_cause: 'ข้อมูลเดิม', signature_uploaded_at: '2026-08-20T03:00:00.000Z',
      },
      { status: 'Vendor Replied', vendor_response: { rootCause: 'ERP validation ผิด' } },
      { itSignatureUrl: 'https://signed.test/ticket.png', vendorSignatureUrl: 'https://signed.test/vendor.png' },
    );

    expect(html).toContain('TCK-001');
    expect(html).toContain('&lt;script&gt;สมชาย&lt;/script&gt;');
    expect(html).toContain('ERP validation ผิด');
    expect(html).toContain('alt="ลายเซ็นรับรอง Ticket"');
    expect(html).toContain('style="width:180px;height:auto;display:block;margin-left:0;margin-right:auto"');
    expect(html).toContain('https://signed.test/vendor.png');
  });

  it('maps an outsourced Ticket with no reply to sections 3 and 4', () => {
    const flow = ticketFormFlow('ส่งต่อ Outsource', { status: 'Sent to Vendor', vendor_response: {} });
    expect(flow.map((step) => step.state)).toEqual(['complete', 'complete', 'current', 'current', 'pending']);
  });

  it('puts a requester-owned signature and section 1 snapshots in the requester fields', () => {
    const html = renderTicketFormTemplate(
      '<p>{{position}}</p><p>{{erp_module}}</p><p>{{incident_date}} {{incident_time}}</p><p>{{requester_signature}}</p><p>{{it_signature}}</p>',
      {
        requester_position_snapshot: 'นักบัญชี',
        erp_module: 'Finance',
        incident_at: '2026-08-26T02:30:00.000Z',
        requester_signature_uploaded_at: '2026-08-26T02:35:00.000Z',
      },
      null,
      { requesterSignatureUrl: 'https://signed.test/requester.png' },
    );

    expect(html).toContain('นักบัญชี');
    expect(html).toContain('Finance');
    expect(html).toContain('09:30');
    expect(html).toContain('https://signed.test/requester.png');
    expect(html).toContain('data-field="it_signature"');
    expect(html).toContain('height:40px');
  });

  it('refreshes signatures inside a saved per-ticket layout', () => {
    const saved = '<p>Requester</p><img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" data-field="requester_signature"><p>IT</p><img src="https://expired.test/it.png" data-field="it_signature">';
    const refreshed = refreshTicketFormSignatureSlots(saved, {
      requesterSignatureUrl: 'https://signed.test/requester-new.png',
      itSignatureUrl: 'https://signed.test/it-new.png',
    });

    expect(refreshed).toContain('https://signed.test/requester-new.png');
    expect(refreshed).toContain('https://signed.test/it-new.png');
    expect(refreshed).not.toContain('expired.test');
    expect(refreshed).toContain('style="width:180px;height:auto;display:block;margin-left:0;margin-right:auto"');
  });

  it('takes the document logo from the organisation setting, not from the stored template', () => {
    const html = renderTicketFormTemplate('<p>{{org_logo}}</p><h1>{{ticket_no}}</h1>', { ticket_no: 'TCK-002' }, null, {
      organizationLogoUrl: 'https://cdn.test/logo.png',
    });

    expect(html).toContain('src="https://cdn.test/logo.png"');
    expect(html).toContain('alt="โลโก้หน่วยงาน"');
  });

  // รูปที่ยังไม่ได้ตั้งค่าไม่ใช่ "ข้อมูลที่ยังไม่กรอก" หัวเอกสารจึงต้องว่าง ไม่ใช่ขีดกลางลอย ๆ
  it('leaves the logo slot empty when no organisation logo is configured', () => {
    expect(renderTicketFormTemplate('<p>{{org_logo}}</p>', {}, null, {})).toBe('<p></p>');
    expect(renderTicketFormTemplate('<p>{{org_logo}}</p>', {}, null, { organizationLogoUrl: 'http://insecure.test/logo.png' })).toBe('<p></p>');
  });

  it('fills the completion date the company committed to in section 3', () => {
    const html = renderTicketFormTemplate(
      '<p>{{target_completion_date}}</p>',
      {},
      { vendor_response: { targetCompletionDate: '2026-09-12' } },
    );

    expect(html).toContain('12/09/2569');
  });

  it('marks Vendor sections not required for an internally resolved Ticket', () => {
    const flow = ticketFormFlow('เสร็จสิ้น');
    expect(flow[2]?.state).toBe('not_required');
    expect(flow[4]?.state).toBe('current');
  });
});
