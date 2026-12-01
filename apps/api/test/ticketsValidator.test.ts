import { describe, expect, it } from 'vitest';
import { addTicketConversationSchema, bulkUpdateTicketsSchema, createTicketSchema, linkTicketMaintenancePlanSchema, listTicketsQuerySchema, requesterReopenTicketSchema, submitTicketFeedbackSchema, ticketFormContentSchema, updateTicketSchema } from '../src/validators/tickets';
import { ratingsMatchCriteria } from '../src/routes/tickets';

const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';

describe('Ticket follow-up timezone contract', () => {
  it('normalizes both legacy Thai inputs and explicitly zoned values before persistence', () => {
    for (const value of ['2026-11-26T09:00', '2026-11-26T09:00:00+07:00', '2026-11-26T02:00:00.000Z']) {
      expect(updateTicketSchema.parse({ waitingFollowUpAt: value }).waitingFollowUpAt).toBe('2026-11-26T02:00:00.000Z');
    }
    expect(updateTicketSchema.safeParse({ waitingFollowUpAt: '2026-02-30T09:00' }).success).toBe(false);
    expect(updateTicketSchema.parse({ assigneeId: null }).assigneeId).toBeNull();
  });
});

describe('ticket list filters', () => {
  it('accepts the Help Desk search, category, priority and paging filters', () => {
    const result = listTicketsQuerySchema.safeParse({
      page: '2',
      pageSize: '10',
      search: 'TCK-20260811',
      categoryId: CATEGORY_ID,
      priority: 'วิกฤต',
      status: 'กำลังดำเนินการ',
      mine: 'true',
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toMatchObject({ page: 2, pageSize: 10, priority: 'วิกฤต' });
  });

  it('accepts sort and order, and rejects an unknown sort direction', () => {
    const result = listTicketsQuerySchema.safeParse({ sort: 'due_at', order: 'asc' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toMatchObject({ sort: 'due_at', order: 'asc' });
    expect(listTicketsQuerySchema.safeParse({ sort: 'due_at', order: 'sideways' }).success).toBe(false);
    expect(listTicketsQuerySchema.safeParse({ sort: 'x'.repeat(61) }).success).toBe(false);
  });

  it('rejects invalid category, priority and oversized search input', () => {
    expect(listTicketsQuerySchema.safeParse({ categoryId: 'not-uuid' }).success).toBe(false);
    expect(listTicketsQuerySchema.safeParse({ priority: 'ด่วนที่สุด' }).success).toBe(false);
    expect(listTicketsQuerySchema.safeParse({ search: 'x'.repeat(121) }).success).toBe(false);
  });

  it('accepts the operational queue filters used by the staff work queue', () => {
    for (const queue of ['unassigned', 'near_sla', 'overdue', 'waiting_follow_up', 'awaiting_acceptance', 'paused']) {
      expect(listTicketsQuerySchema.safeParse({ queue }).success).toBe(true);
    }
  });
});

describe('ticket requester reopen and PM link forms', () => {
  it('requires a reason when a requester sends a resolved Ticket back', () => {
    expect(requesterReopenTicketSchema.safeParse({ reason: 'ยังใช้งานไม่ได้' }).success).toBe(true);
    expect(requesterReopenTicketSchema.safeParse({ reason: '   ' }).success).toBe(false);
  });

  it('accepts an exact PM round link and restricts the relationship type', () => {
    expect(linkTicketMaintenancePlanSchema.safeParse({
      maintenancePlanId: CATEGORY_ID,
      relationship: 'root_cause',
      notes: 'พบปัญหาในรอบ PM นี้',
    }).success).toBe(true);
    expect(linkTicketMaintenancePlanSchema.safeParse({ maintenancePlanId: CATEGORY_ID, relationship: 'unknown' }).success).toBe(false);
  });
});

describe('ticket create form', () => {
  it('accepts the asset and security fields from the Help Desk modal', () => {
    const result = createTicketSchema.safeParse({
      title: 'เปิดเครื่องไม่ได้',
      categoryId: CATEGORY_ID,
      priority: 'สูง',
      description: 'กดปุ่มแล้วเครื่องไม่ตอบสนอง',
      requesterPhone: '1234',
      incidentAt: '2026-08-26T09:30',
      erpModule: 'Inventory',
      location: 'ชั้น 2',
      assetId: '22222222-2222-4222-8222-222222222222',
      isSecurity: true,
    });
    expect(result.success).toBe(true);
  });

  it('rejects an invalid problem date/time for section 1 while keeping old clients compatible', () => {
    const base = {
      title: 'เปิดเครื่องไม่ได้',
      categoryId: CATEGORY_ID,
      description: 'กดปุ่มแล้วเครื่องไม่ตอบสนอง',
    };
    expect(createTicketSchema.safeParse(base).success).toBe(true);
    expect(createTicketSchema.safeParse({ ...base, incidentAt: 'ไม่ใช่วันที่' }).success).toBe(false);
  });
});

describe('ticket satisfaction form', () => {
  const ratings = { responsiveness: 5, workQuality: 4, serviceManners: 5, expertise: 4, communication: 3 };

  it('accepts all five criteria from 1 to 5 with an optional comment', () => {
    expect(submitTicketFeedbackSchema.safeParse({ ratings }).success).toBe(true);
    expect(submitTicketFeedbackSchema.safeParse({ ratings, feedback: 'บริการรวดเร็ว' }).success).toBe(true);
  });

  it('rejects empty criteria and scores outside 1 to 5', () => {
    expect(submitTicketFeedbackSchema.safeParse({ ratings: {} }).success).toBe(false);
    expect(submitTicketFeedbackSchema.safeParse({ ratings: { ...ratings, expertise: 6 } }).success).toBe(false);
  });

  it('requires submitted keys to exactly match the currently active criteria', () => {
    const keys = Object.keys(ratings);
    expect(ratingsMatchCriteria(ratings, keys)).toBe(true);
    expect(ratingsMatchCriteria({ responsiveness: 5 }, keys)).toBe(false);
    expect(ratingsMatchCriteria({ ...ratings, retiredCriterion: 3 }, keys)).toBe(false);
  });
});

describe('ticket conversation form', () => {
  it('accepts public comments and internal notes with bounded content', () => {
    expect(addTicketConversationSchema.safeParse({ message: 'ขอข้อมูลเพิ่ม', visibility: 'public' }).success).toBe(true);
    expect(addTicketConversationSchema.safeParse({ message: 'ตรวจสอบกับทีมระบบ', visibility: 'internal' }).success).toBe(true);
  });

  it('rejects empty and oversized conversation entries', () => {
    expect(addTicketConversationSchema.safeParse({ message: '   ', visibility: 'public' }).success).toBe(false);
    expect(addTicketConversationSchema.safeParse({ message: 'x'.repeat(2001), visibility: 'internal' }).success).toBe(false);
  });
});

describe('bulk ticket update', () => {
  const ID = '22222222-2222-4222-8222-222222222222';

  it('รับการมอบหมายและเปลี่ยนสถานะระหว่างทำงาน', () => {
    expect(bulkUpdateTicketsSchema.safeParse({ ids: [ID], status: 'กำลังดำเนินการ' }).success).toBe(true);
    expect(bulkUpdateTicketsSchema.safeParse({ ids: [ID], assigneeId: ID }).success).toBe(true);
    expect(bulkUpdateTicketsSchema.safeParse({ ids: [ID], assigneeId: null }).success).toBe(true);
  });

  it('ไม่ยอมให้ปิดงาน ยกเลิก ส่งต่อ Outsource หรือยกระดับแบบทีละชุด', () => {
    for (const status of ['ปิดงาน', 'ยกเลิก', 'ส่งต่อ Outsource', 'ยกระดับเป็น Incident', 'เสร็จสิ้น']) {
      expect(bulkUpdateTicketsSchema.safeParse({ ids: [ID], status }).success).toBe(false);
    }
  });

  it('ต้องระบุสิ่งที่จะเปลี่ยนอย่างน้อยหนึ่งอย่าง', () => {
    expect(bulkUpdateTicketsSchema.safeParse({ ids: [ID] }).success).toBe(false);
    expect(bulkUpdateTicketsSchema.safeParse({ ids: [ID], note: 'หมายเหตุ' }).success).toBe(false);
  });

  it('จำกัดจำนวนต่อครั้ง และปฏิเสธ id ที่ไม่ใช่ uuid', () => {
    expect(bulkUpdateTicketsSchema.safeParse({ ids: [], assigneeId: ID }).success).toBe(false);
    expect(bulkUpdateTicketsSchema.safeParse({ ids: Array.from({ length: 51 }, () => ID), assigneeId: ID }).success).toBe(false);
    expect(bulkUpdateTicketsSchema.safeParse({ ids: ['not-uuid'], assigneeId: ID }).success).toBe(false);
  });
});

describe('ticket form content', () => {
  it('รับเอกสารที่จัดรูปมาแล้วตามปกติ', () => {
    expect(ticketFormContentSchema.safeParse({ contentHtml: '<h1>แบบฟอร์ม</h1>' }).success).toBe(true);
  });

  it('ปฏิเสธเอกสารว่าง เพราะการบันทึกทับด้วยของว่างคือการลบเอกสารโดยไม่ตั้งใจ', () => {
    expect(ticketFormContentSchema.safeParse({ contentHtml: '   ' }).success).toBe(false);
    expect(ticketFormContentSchema.safeParse({ contentHtml: '' }).success).toBe(false);
  });

  it('ปฏิเสธเอกสารที่ใหญ่เกินเพดานเดียวกับ Form Studio และ check constraint ของฐานข้อมูล', () => {
    expect(ticketFormContentSchema.safeParse({ contentHtml: 'ก'.repeat(300_001) }).success).toBe(false);
  });
});
