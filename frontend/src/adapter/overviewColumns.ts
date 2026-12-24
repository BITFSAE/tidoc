export const baseColumns = [
  { id: 'index', label: '序号' },
  { id: 'claimant', label: '报账人' },
  { id: 'reviewer', label: '审核人' },
  { id: 'title', label: '抬头' },
  { id: 'status', label: '状态' },
  { id: 'materials', label: '材料状态' },
  { id: 'check_status', label: '校验' },
  { id: 'invoice_no', label: '发票号码' },
  { id: 'invoice_date', label: '发票日期' },
  { id: 'seller', label: '销售方' },
  { id: 'total', label: '价税合计' },
  { id: 'paid_amount', label: '实付金额' },
  { id: 'actual_item_name', label: '实际物资名称' },
  { id: 'notes', label: '备注' },
  { id: 'attachments', label: '附件数' },
];

export const railwayColumns = [
  { id: 'invoice_type', label: '票据类型' },
  { id: 'railway_business', label: '客票业务' },
  { id: 'passenger', label: '乘车人' },
  { id: 'departure', label: '出发站' },
  { id: 'arrival', label: '到达站' },
  { id: 'train', label: '车次' },
  { id: 'travel_date', label: '乘车日期' },
  { id: 'departure_time', label: '发车时间' },
  { id: 'seat_class', label: '席别' },
  { id: 'ticket_number', label: '电子客票号' },
];

const key = 'tidoc.overview.hiddenColumns';

export function readHiddenColumns(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(ids) && baseColumns.some(c => !ids.includes(c.id))) {
      return [...baseColumns, ...railwayColumns].filter(c => ids.includes(c.id)).map(c => c.id);
    }
  } catch { /* Storage may be unavailable. */ }
  return [];
}

export function saveHiddenColumns(ids: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch { /* The export has already completed. */ }
}
