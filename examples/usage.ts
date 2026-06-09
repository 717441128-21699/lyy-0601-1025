import { RevenueSharingSDK, ParticipantRole, SharingStatus, ErrorCode, ReconciliationGroupBy, BatchConfirmCategory, CsvExportType } from '../src';

const sdk = new RevenueSharingSDK();

console.log('========== 数据要素收益分账 SDK 使用示例 ==========\n');

console.log('--- 1. 配置参与方 ---');
const participants = [
  {
    id: 'P001',
    name: '数据提供方A',
    role: ParticipantRole.DATA_PROVIDER,
    taxRate: 6,
    bankAccount: '6222****1234'
  },
  {
    id: 'P002',
    name: '平台运营方',
    role: ParticipantRole.PLATFORM,
    taxRate: 6,
    bankAccount: '6222****5678'
  },
  {
    id: 'P003',
    name: '渠道合作方',
    role: ParticipantRole.CHANNEL,
    taxRate: 3,
    bankAccount: '6222****9012'
  },
  {
    id: 'P004',
    name: '数据处理方',
    role: ParticipantRole.DATA_PROCESSOR,
    taxRate: 6,
    bankAccount: '6222****3456'
  }
];

const addResult = sdk.batchAddParticipants(participants);
if (addResult.success) {
  console.log(`成功添加 ${participants.length} 个参与方\n`);
} else {
  console.log('添加参与方失败:', addResult.error?.message, '\n');
}

console.log('参与方列表:');
sdk.getAllParticipants().data?.forEach((p) => {
  console.log(`  ${p.id} - ${p.name} (${p.role}, 税率: ${p.taxRate}%)`);
});
console.log();

console.log('--- 2. 注册订单 ---');
const orderId = 'ORD202401001';
const registerResult = sdk.registerOrder({
  orderId,
  batchId: 'BATCH202401',
  productId: 'DATA001',
  productName: '用户画像数据集',
  totalAmount: 10000,
  channelFee: 500,
  serviceFee: 300,
  participantConfigs: [
    { participantId: 'P001', ratio: 50, priority: 1 },
    { participantId: 'P002', ratio: 25, priority: 2 },
    { participantId: 'P003', ratio: 15, priority: 3 },
    { participantId: 'P004', ratio: 10, priority: 4, fixedAmount: 100 }
  ],
  settlementCycle: 'T+7',
  remarks: '首批数据产品交易'
});

if (registerResult.success) {
  console.log(`订单 ${orderId} 注册成功，状态: ${registerResult.data?.status}\n`);
} else {
  console.log('订单注册失败:', registerResult.error?.message, '\n');
}

console.log('--- 3. 分账预览 ---');
const previewResult = sdk.previewSharing(orderId);
if (previewResult.success && previewResult.data) {
  const result = previewResult.data;
  console.log(`订单号: ${result.orderId}`);
  console.log(`产品金额: ¥${result.totalAmount.toFixed(2)}`);
  console.log(`渠道费: ¥${result.channelFee.toFixed(2)}`);
  console.log(`服务费: ¥${result.serviceFee.toFixed(2)}`);
  console.log(`可分配金额: ¥${result.distributableAmount.toFixed(2)}`);
  console.log(`总税额: ¥${result.totalTax.toFixed(2)}`);
  console.log(`结算周期: ${result.settlementCycle}`);
  console.log();

  console.log('参与方分账明细:');
  result.participantResults.forEach((pr) => {
    console.log(`\n  ${pr.participantName} (${pr.role}):`);
    console.log(`    分配比例: ${pr.ratio}%`);
    console.log(`    基础金额: ¥${pr.baseAmount.toFixed(2)}`);
    if (pr.deductions.length > 0) {
      console.log(`    扣减项:`);
      pr.deductions.forEach((d) => {
        console.log(`      - ${d.name}: ¥${d.amount.toFixed(2)} (${d.description})`);
      });
    }
    console.log(`    扣减合计: ¥${pr.totalDeduction.toFixed(2)}`);
    console.log(`    税前金额: ¥${pr.preTaxAmount.toFixed(2)}`);
    console.log(`    税额 (${pr.taxRate}%): ¥${pr.taxAmount.toFixed(2)}`);
    console.log(`    税后金额: ¥${pr.afterTaxAmount.toFixed(2)}`);
    console.log(`    最终应收: ¥${pr.finalAmount.toFixed(2)}`);
  });

  if (result.warnings.length > 0) {
    console.log('\n  警告信息:');
    result.warnings.forEach((w) => console.log(`    ⚠️  ${w}`));
  }
  console.log();
} else {
  console.log('分账预览失败:', previewResult.error?.message, '\n');
}

console.log('--- 4. 确认分账 ---');
const confirmResult = sdk.confirmSharing({
  orderId,
  operator: 'admin',
  confirmRemark: '财务审核通过'
});
if (confirmResult.success) {
  console.log(`订单 ${orderId} 确认成功，状态: ${confirmResult.data?.status}`);
  console.log(`确认时间: ${confirmResult.data?.confirmedAt?.toISOString()}\n`);
} else {
  console.log('确认失败:', confirmResult.error?.message, '\n');
}

console.log('--- 5. 重复确认测试 ---');
const duplicateConfirm = sdk.confirmSharing({ orderId });
if (!duplicateConfirm.success) {
  console.log(`重复确认正确拦截: ${duplicateConfirm.error?.message}`);
  console.log(`错误码: ${duplicateConfirm.error?.code}\n`);
}

console.log('--- 6. 查询订单状态 ---');
const statusResult = sdk.getOrderStatus(orderId);
if (statusResult.success) {
  console.log(`订单 ${orderId} 当前状态: ${statusResult.data}\n`);
}

console.log('--- 7. 注册第二个订单 ---');
const orderId2 = 'ORD202401002';
sdk.registerOrder({
  orderId: orderId2,
  batchId: 'BATCH202401',
  productId: 'DATA002',
  productName: '消费行为数据集',
  totalAmount: 8000,
  channelFee: 400,
  serviceFee: 240,
  participantConfigs: [
    { participantId: 'P001', ratio: 60 },
    { participantId: 'P002', ratio: 20 },
    { participantId: 'P003', ratio: 20 }
  ],
  settlementCycle: 'T+7'
});
sdk.confirmSharing({ orderId: orderId2 });
console.log(`订单 ${orderId2} 已注册并确认\n`);

console.log('--- 8. 比例不足测试 ---');
const badOrderResult = sdk.registerOrder({
  orderId: 'BAD001',
  productId: 'TEST',
  productName: '测试订单',
  totalAmount: 1000,
  channelFee: 0,
  serviceFee: 0,
  participantConfigs: [
    { participantId: 'P001', ratio: 50 },
    { participantId: 'P002', ratio: 40 }
  ],
  settlementCycle: 'T+7'
});
if (!badOrderResult.success && badOrderResult.error?.code === ErrorCode.RATIO_NOT_100) {
  console.log(`比例校验正确拦截: ${badOrderResult.error.message}\n`);
}

console.log('--- 9. 金额为负测试 ---');
const negativeResult = sdk.validateAmounts(1000, -100, 0);
if (!negativeResult.success && negativeResult.error?.code === ErrorCode.NEGATIVE_AMOUNT) {
  console.log(`负金额校验正确拦截: ${negativeResult.error.message}\n`);
}

console.log('--- 10. 批次汇总 ---');
const batchResult = sdk.getBatchSummary('BATCH202401');
if (batchResult.success && batchResult.data) {
  const summary = batchResult.data;
  console.log(`批次号: ${summary.batchId}`);
  console.log(`订单数量: ${summary.orderCount}`);
  console.log(`总金额: ¥${summary.totalAmount.toFixed(2)}`);
  console.log(`总渠道费: ¥${summary.totalChannelFee.toFixed(2)}`);
  console.log(`总服务费: ¥${summary.totalServiceFee.toFixed(2)}`);
  console.log(`总可分配: ¥${summary.totalDistributableAmount.toFixed(2)}`);
  console.log(`总税额: ¥${summary.totalTax.toFixed(2)}`);
  console.log(`批次状态: ${summary.status}`);
  console.log();
  console.log('参与方汇总:');
  summary.participantSummaries.forEach((ps) => {
    console.log(`  ${ps.participantName}: ¥${ps.totalAmount.toFixed(2)} (${ps.orderCount}笔)`);
  });
  console.log();
}

console.log('--- 11. 对账摘要 ---');
const now = new Date();
const lastMonth = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
const reconResult = sdk.getReconciliationSummary(lastMonth, now);
if (reconResult.success && reconResult.data) {
  const recon = reconResult.data;
  console.log(`统计周期: ${recon.startDate.toLocaleDateString()} - ${recon.endDate.toLocaleDateString()}`);
  console.log(`总订单数: ${recon.totalOrders}`);
  console.log(`总金额: ¥${recon.totalAmount.toFixed(2)}`);
  console.log(`总可分配: ¥${recon.totalDistributable.toFixed(2)}`);
  console.log(`总税额: ¥${recon.totalTax.toFixed(2)}`);
  console.log();
  console.log('参与方明细:');
  recon.participantBreakdown.forEach((pb) => {
    console.log(`  ${pb.participantName}:`);
    console.log(`    税前合计: ¥${pb.totalPreTax.toFixed(2)}`);
    console.log(`    税额合计: ¥${pb.totalTax.toFixed(2)}`);
    console.log(`    税后合计: ¥${pb.totalAfterTax.toFixed(2)}`);
    console.log(`    订单数: ${pb.orderCount}`);
  });
  console.log();
  console.log('状态统计:');
  Object.entries(recon.statusSummary).forEach(([status, count]) => {
    if (count > 0) {
      console.log(`  ${status}: ${count}笔`);
    }
  });
  console.log();
}

console.log('--- 12. 撤销测试 ---');
const cancelOrderId = 'CANCEL_TEST';
sdk.registerOrder({
  orderId: cancelOrderId,
  productId: 'TEST',
  productName: '撤销测试订单',
  totalAmount: 5000,
  channelFee: 0,
  serviceFee: 0,
  participantConfigs: [
    { participantId: 'P001', ratio: 60 },
    { participantId: 'P002', ratio: 40 }
  ],
  settlementCycle: 'T+7'
});
sdk.previewSharing(cancelOrderId);

const cancelResult = sdk.cancelSharing({
  orderId: cancelOrderId,
  cancelReason: '客户取消订单'
});
if (cancelResult.success) {
  console.log(`订单 ${cancelOrderId} 取消成功，状态: ${cancelResult.data?.status}`);
  console.log(`取消备注: ${cancelResult.data?.remarks}\n`);
}

console.log('--- 13. 重算测试 ---');
const recalcOrderId = 'RECALC_TEST';
sdk.registerOrder({
  orderId: recalcOrderId,
  productId: 'TEST',
  productName: '重算测试订单',
  totalAmount: 3000,
  channelFee: 0,
  serviceFee: 0,
  participantConfigs: [
    { participantId: 'P001', ratio: 70 },
    { participantId: 'P002', ratio: 30 }
  ],
  settlementCycle: 'T+7'
});
sdk.previewSharing(recalcOrderId);

sdk.updateOrderParticipantConfigs(recalcOrderId, [
  { participantId: 'P001', ratio: 60 },
  { participantId: 'P002', ratio: 25 },
  { participantId: 'P003', ratio: 15 }
]);

const recalcResult = sdk.recalculateSharing(recalcOrderId);
if (recalcResult.success) {
  console.log(`订单 ${recalcOrderId} 重算成功，状态: ${recalcResult.data?.orderId ? '完成' : '失败'}`);
  recalcResult.data?.participantResults.forEach((pr) => {
    console.log(`  ${pr.participantName}: ¥${pr.finalAmount.toFixed(2)} (${pr.ratio}%)`);
  });
  console.log();
}

console.log('--- 14. 严格数字校验测试 ---');
console.log('  14.1 NaN 测试:');
const nanResult = sdk.validateAmounts(NaN as any, 0, 0);
if (!nanResult.success) {
  console.log(`    ✅ NaN 正确拦截: ${nanResult.error?.message}`);
}

console.log('  14.2 Infinity 测试:');
const infResult = sdk.validateAmounts(Infinity as any, 0, 0);
if (!infResult.success) {
  console.log(`    ✅ Infinity 正确拦截: ${infResult.error?.message}`);
}

console.log('  14.3 小数精度超限测试（金额3位小数）:');
const precisionResult = sdk.validateAmounts(100.123, 0, 0);
if (!precisionResult.success) {
  console.log(`    ✅ 精度超限正确拦截: ${precisionResult.error?.message}`);
}

console.log('  14.4 空值测试:');
const nullResult = sdk.validateAmounts(null as any, 0, 0);
if (!nullResult.success) {
  console.log(`    ✅ 空值正确拦截: ${nullResult.error?.message}`);
}

console.log('  14.5 比例精度超限测试（5位小数）:');
const ratioPrecisionResult = sdk.validateParticipantConfigs([
  { participantId: 'P001', ratio: 50.12345 },
  { participantId: 'P002', ratio: 49.87655 }
]);
if (!ratioPrecisionResult.success) {
  console.log(`    ✅ 比例精度正确拦截: ${ratioPrecisionResult.error?.message}`);
}

console.log('  14.6 税率超限测试（超过100%）:');
const badTaxResult = sdk.addParticipant({
  id: 'BAD_TAX',
  name: '坏税率测试',
  role: ParticipantRole.OTHER,
  taxRate: 120,
  bankAccount: 'test'
});
if (!badTaxResult.success) {
  console.log(`    ✅ 税率超限正确拦截: ${badTaxResult.error?.message}`);
}
console.log();

console.log('--- 15. 深拷贝验证测试 ---');
console.log('  15.1 外部修改参与方对象不影响内部数据:');
const externalParticipant = {
  id: 'P005',
  name: '外部参与方',
  role: ParticipantRole.OTHER,
  taxRate: 6,
  bankAccount: 'test'
};
sdk.addParticipant(externalParticipant);
externalParticipant.name = '被修改的名称';
externalParticipant.taxRate = 10;
const storedParticipant = sdk.getParticipant('P005');
if (storedParticipant.success && storedParticipant.data?.name === '外部参与方') {
  console.log(`    ✅ 深拷贝生效，内部数据未被修改: ${storedParticipant.data.name}`);
}

console.log('  15.2 查询返回的订单修改不影响内部数据:');
const queriedOrder = sdk.getOrder(orderId);
if (queriedOrder.success && queriedOrder.data) {
  (queriedOrder.data as any).totalAmount = 99999;
  (queriedOrder.data as any).productName = '被篡改的名称';
  const freshOrder = sdk.getOrder(orderId);
  if (freshOrder.success && freshOrder.data?.totalAmount === 10000) {
    console.log(`    ✅ 查询返回副本，内部数据未被篡改: 金额=${freshOrder.data.totalAmount}, 名称=${freshOrder.data.productName}`);
  }
}

console.log('  15.3 外部修改参与方配置数组不影响订单:');
const externalConfigs = [
  { participantId: 'P001', ratio: 50 },
  { participantId: 'P002', ratio: 50 }
];
const newOrderId = 'DEEP_COPY_TEST';
sdk.registerOrder({
  orderId: newOrderId,
  productId: 'TEST',
  productName: '深拷贝测试订单',
  totalAmount: 1000,
  channelFee: 0,
  serviceFee: 0,
  participantConfigs: externalConfigs,
  settlementCycle: 'T+7'
});
sdk.previewSharing(newOrderId);
externalConfigs[0].ratio = 100;
externalConfigs[1].ratio = 0;
const newOrder = sdk.getOrder(newOrderId);
if (newOrder.success && newOrder.data?.participantConfigs[0].ratio === 50) {
  console.log(`    ✅ 配置数组深拷贝生效，内部比例未被修改: ${newOrder.data.participantConfigs[0].ratio}%`);
}
console.log();

console.log('--- 16. 批量确认入账测试 ---');
const batchOrderIds: string[] = [];
for (let i = 1; i <= 5; i++) {
  const oid = `BATCH_ORD_${i}`;
  batchOrderIds.push(oid);
  sdk.registerOrder({
    orderId: oid,
    batchId: 'BATCH_CONFIRM_TEST',
    productId: 'TEST',
    productName: `批量测试订单${i}`,
    totalAmount: 1000 * i,
    channelFee: 0,
    serviceFee: 0,
    participantConfigs: [
      { participantId: 'P001', ratio: 60 },
      { participantId: 'P002', ratio: 40 }
    ],
    settlementCycle: 'T+7'
  });
  sdk.previewSharing(oid);
}

sdk.confirmSharing({ orderId: batchOrderIds[0] });

const batchConfirmResult = sdk.batchConfirmSharing({
  orderIds: [
    batchOrderIds[0],
    batchOrderIds[1],
    batchOrderIds[2],
    cancelOrderId,
    'NON_EXIST_ORDER'
  ],
  operator: 'batch_admin',
  confirmRemark: '批量确认'
});

if (batchConfirmResult.success && batchConfirmResult.data) {
  const result = batchConfirmResult.data;
  console.log(`批量确认完成: 总${result.totalCount}笔，成功${result.successCount}笔，失败${result.failedCount}笔`);
  console.log();

  const categoryLabels: Record<BatchConfirmCategory, string> = {
    [BatchConfirmCategory.SUCCESS]: '✅ 确认成功',
    [BatchConfirmCategory.DUPLICATE]: '⚠️  重复确认',
    [BatchConfirmCategory.CANCELLED]: '🚫 已取消',
    [BatchConfirmCategory.FAILED]: '❌ 确认失败',
    [BatchConfirmCategory.NOT_FOUND]: '❓ 订单不存在'
  };

  for (const category of Object.values(BatchConfirmCategory)) {
    const items = result.items.filter((i: any) => i.category === category);
    if (items.length > 0) {
      console.log(`${categoryLabels[category]} (${items.length}笔):`);
      for (const item of items) {
        const reason = item.errorMessage ? ` - ${item.errorMessage}` : '';
        console.log(`  ${item.orderId}: ${item.finalStatus}${reason}`);
      }
      console.log();
    }
  }
}

console.log('--- 17. 多维度对账测试 ---');
const startDate = new Date(2020, 0, 1);
const endDate = new Date();

console.log('  17.1 按参与方分组对账:');
const reconByParticipant = sdk.getDetailedReconciliation(startDate, endDate, ReconciliationGroupBy.PARTICIPANT);
if (reconByParticipant.success && reconByParticipant.data) {
  const dr = reconByParticipant.data;
  console.log(`    分组数: ${dr.groups.length}`);
  console.log(`    金额校验: ${dr.verification.amountMatches ? '✅ 通过' : '❌ 失败'}`);
  console.log(`    税额校验: ${dr.verification.taxMatches ? '✅ 通过' : '❌ 失败'}`);
  dr.verification.details.forEach((d) => console.log(`      - ${d}`));
  console.log();

  console.log('  财务对账摘要文本（前300字符）:');
  console.log('    ' + dr.financialSummaryText.substring(0, 300).replace(/\n/g, '\n    '));
  console.log('    ...（省略）\n');
}

console.log('  17.2 按结算周期分组对账:');
const reconByCycle = sdk.getDetailedReconciliation(startDate, endDate, ReconciliationGroupBy.SETTLEMENT_CYCLE);
if (reconByCycle.success && reconByCycle.data) {
  const dr = reconByCycle.data;
  console.log(`    分组数: ${dr.groups.length}`);
  dr.groups.forEach((g) => {
    console.log(`    ${g.groupName}: ${g.orderCount}笔，税后合计 ¥${g.totalAfterTax.toFixed(2)}`);
  });
  console.log();
}

console.log('  17.3 按状态分组对账:');
const reconByStatus = sdk.getDetailedReconciliation(startDate, endDate, ReconciliationGroupBy.STATUS);
if (reconByStatus.success && reconByStatus.data) {
  const dr = reconByStatus.data;
  console.log(`    分组数: ${dr.groups.length}`);
  dr.groups.forEach((g) => {
    console.log(`    ${g.groupName}: ${g.orderCount}笔，金额 ¥${g.totalAmount.toFixed(2)}`);
  });
  console.log();
}

console.log('  17.4 财务结构化摘要:');
const baseRecon = sdk.getReconciliationSummary(startDate, endDate);
if (baseRecon.success && baseRecon.data) {
  const fs = sdk.generateFinancialSummary(baseRecon.data, '测试对账');
  if (fs.success && fs.data) {
    const data = fs.data;
    console.log(`    标题: ${data.title}`);
    console.log(`    周期: ${data.period}`);
    console.log('    明细:');
    data.lines.forEach((line) => {
      if (line.label) {
        const indent = '  '.repeat(line.indent || 0);
        console.log(`      ${indent}${line.label}: ¥${line.amount.toFixed(2)}`);
      }
    });
    console.log(`    合计: ${data.totalLine.label}: ¥${data.totalLine.amount.toFixed(2)}`);
    console.log();
  }
}

console.log('--- 18. 更多边界测试 ---');
console.log('  18.1 固定扣减金额精度测试:');
const fixedPrecisionTest = sdk.validateParticipantConfigs([
  { participantId: 'P001', ratio: 50, fixedAmount: 10.123 },
  { participantId: 'P002', ratio: 50 }
]);
if (!fixedPrecisionTest.success) {
  console.log(`    ✅ 固定扣减精度正确拦截: ${fixedPrecisionTest.error?.message}`);
}

console.log('  18.2 参与方ID重复测试:');
const duplicateIdTest = sdk.addParticipant({
  id: 'P001',
  name: '重复ID',
  role: ParticipantRole.OTHER,
  taxRate: 6,
  bankAccount: 'test'
});
if (!duplicateIdTest.success) {
  console.log(`    ✅ 重复ID正确拦截: ${duplicateIdTest.error?.message}`);
}

console.log('  18.3 空参与方配置测试:');
const emptyConfigsTest = sdk.validateParticipantConfigs([]);
if (!emptyConfigsTest.success) {
  console.log(`    ✅ 空配置正确拦截: ${emptyConfigsTest.error?.message}`);
}

console.log('  18.4 批次号为空测试:');
const emptyBatchTest = sdk.getBatchSummary('');
if (!emptyBatchTest.success) {
  console.log(`    ✅ 空批次号正确拦截: ${emptyBatchTest.error?.message}`);
}
console.log();

console.log('--- 19. 审计日志测试 ---');
const auditOrderId = 'AUDIT_TEST_001';
sdk.registerOrder({
  orderId: auditOrderId,
  productId: 'TEST',
  productName: '审计日志测试订单',
  totalAmount: 5000,
  channelFee: 0,
  serviceFee: 0,
  participantConfigs: [
    { participantId: 'P001', ratio: 60 },
    { participantId: 'P002', ratio: 40 }
  ],
  settlementCycle: 'T+7'
});
sdk.previewSharing(auditOrderId);
sdk.confirmSharing({ orderId: auditOrderId, operator: 'audit_admin', confirmRemark: '审计测试确认' });
sdk.cancelSharing({ orderId: auditOrderId, operator: 'audit_operator', cancelReason: '审计测试取消' });

const auditLogs = sdk.getAuditLogs(auditOrderId);
if (auditLogs.success && auditLogs.data) {
  console.log(`  订单 ${auditOrderId} 的审计日志 (${auditLogs.data.length} 条):`);
  auditLogs.data.forEach((log, index) => {
    console.log(`    ${index + 1}. [${log.operationTime.toLocaleTimeString()}] ${log.operationType}`);
    console.log(`       操作人: ${log.operator || '未指定'}, 状态: ${log.previousStatus} → ${log.newStatus}`);
    if (log.remarks) console.log(`       备注: ${log.remarks}`);
  });
}
console.log();

console.log('--- 20. 幂等批次号测试 ---');
const idempotentKey = 'IDEMPOTENT_BATCH_001';
const idemOrderIds = ['IDEM_ORD_1', 'IDEM_ORD_2', 'IDEM_ORD_3'];
for (const oid of idemOrderIds) {
  sdk.registerOrder({
    orderId: oid,
    productId: 'TEST',
    productName: '幂等测试订单',
    totalAmount: 2000,
    channelFee: 0,
    serviceFee: 0,
    participantConfigs: [
      { participantId: 'P001', ratio: 60 },
      { participantId: 'P002', ratio: 40 }
    ],
    settlementCycle: 'T+7'
  });
  sdk.previewSharing(oid);
}

console.log('  20.1 第一次提交批量确认:');
const firstResult = sdk.batchConfirmSharing({
  orderIds: idemOrderIds,
  idempotentKey,
  operator: 'idem_admin',
  confirmRemark: '幂等测试'
});
if (firstResult.success && firstResult.data) {
  console.log(`    幂等标记: ${firstResult.data.isIdempotent}, 成功: ${firstResult.data.successCount}笔`);
}

console.log('  20.2 重复提交相同幂等号:');
const secondResult = sdk.batchConfirmSharing({
  orderIds: idemOrderIds,
  idempotentKey,
  operator: 'idem_admin',
  confirmRemark: '幂等测试'
});
if (secondResult.success && secondResult.data) {
  console.log(`    幂等标记: ${secondResult.data.isIdempotent}, 成功: ${secondResult.data.successCount}笔`);
  console.log(`    ✅ 幂等生效: ${secondResult.data.isIdempotent ? '返回缓存结果' : '异常'}`);
}
console.log();

console.log('--- 21. 不存在订单状态测试 ---');
const notFoundResult = sdk.batchConfirmSharing({
  orderIds: ['NOT_EXIST_1', 'NOT_EXIST_2', orderId2]
});
if (notFoundResult.success && notFoundResult.data) {
  const notFoundItems = notFoundResult.data.items.filter((i: any) => i.category === BatchConfirmCategory.NOT_FOUND);
  console.log(`  不存在订单数量: ${notFoundItems.length}`);
  notFoundItems.forEach((item: any) => {
    console.log(`    ${item.orderId}: finalStatus = ${item.finalStatus}, message = ${item.errorMessage}`);
    if (item.finalStatus === 'NOT_FOUND') {
      console.log(`    ✅ 不存在订单正确显示 NOT_FOUND 状态`);
    }
  });
}
console.log();

console.log('--- 22. 按角色分组对账测试 ---');
const roleRecon = sdk.getDetailedReconciliation(startDate, endDate, ReconciliationGroupBy.ROLE);
if (roleRecon.success && roleRecon.data) {
  console.log(`  按角色分组数: ${roleRecon.data.groups.length}`);
  roleRecon.data.groups.forEach((group) => {
    console.log(`    ${group.groupName}:`);
    console.log(`      订单数: ${group.orderCount}, 税前: ¥${group.totalPreTax.toFixed(2)}, 税额: ¥${group.totalTax.toFixed(2)}, 税后: ¥${group.totalAfterTax.toFixed(2)}`);
    if (group.totalDeduction > 0) {
      console.log(`      扣减合计: ¥${group.totalDeduction.toFixed(2)}`);
    }
  });
  console.log(`  金额校验: ${roleRecon.data.verification.amountMatches ? '✅ 通过' : '❌ 失败'}`);
  console.log(`  税额校验: ${roleRecon.data.verification.taxMatches ? '✅ 通过' : '❌ 失败'}`);
  roleRecon.data.verification.details.forEach((d) => console.log(`    - ${d}`));
}
console.log();

console.log('--- 23. CSV 导出测试 ---');
console.log('  23.1 订单维度 CSV 导出:');
const orderCsvResult = sdk.exportToCsv(startDate, endDate, {
  type: CsvExportType.ORDER_LEVEL,
  includeHeader: true,
  emptyMessage: '暂无订单数据'
});
if (orderCsvResult.success && orderCsvResult.data) {
  console.log(`    导出行数: ${orderCsvResult.data.rowCount}`);
  console.log(`    前 300 字符:\n${orderCsvResult.data.content.substring(0, 300).replace(/\n/g, '\n    ')}`);
  console.log('    ...');
}

console.log('  23.2 参与方维度 CSV 导出:');
const participantCsvResult = sdk.exportToCsv(startDate, endDate, {
  type: CsvExportType.PARTICIPANT_LEVEL,
  includeHeader: true,
  emptyMessage: '暂无分账数据'
});
if (participantCsvResult.success && participantCsvResult.data) {
  console.log(`    导出行数: ${participantCsvResult.data.rowCount}`);
  console.log(`    前 300 字符:\n${participantCsvResult.data.content.substring(0, 300).replace(/\n/g, '\n    ')}`);
  console.log('    ...');
}

console.log('  23.3 空数据 CSV 导出:');
const futureDate = new Date(2100, 0, 1);
const emptyCsvResult = sdk.exportToCsv(futureDate, futureDate, {
  type: CsvExportType.ORDER_LEVEL,
  emptyMessage: '指定时间段内无订单数据，请检查查询条件'
});
if (emptyCsvResult.success && emptyCsvResult.data) {
  console.log(`    空数据返回: ${emptyCsvResult.data.content}`);
  console.log(`    ✅ 空数据正确返回业务展示说明`);
}
console.log();

console.log('--- 24. 财务摘要实付合计验证 ---');
const reconWithDeduction = sdk.getReconciliationSummary(startDate, endDate);
if (reconWithDeduction.success && reconWithDeduction.data) {
  const financialSummary = sdk.generateFinancialSummary(reconWithDeduction.data, '实付合计验证');
  if (financialSummary.success && financialSummary.data) {
    console.log(`  标题: ${financialSummary.data.title}`);
    console.log(`  周期: ${financialSummary.data.period}`);
    console.log('  明细:');
    let hasDeduction = false;
    financialSummary.data.lines.forEach((line) => {
      if (line.label && line.label.includes('固定扣减')) {
        hasDeduction = true;
      }
      if (line.label) {
        const indent = '  '.repeat(line.indent || 0);
        console.log(`    ${indent}${line.label}: ¥${line.amount.toFixed(2)}`);
      }
    });
    console.log(`  实付合计: ¥${financialSummary.data.totalLine.amount.toFixed(2)}`);

    const participantAfterTaxTotal = reconWithDeduction.data.participantBreakdown.reduce(
      (s, p) => s + p.totalAfterTax, 0
    );
    const diff = financialSummary.data.totalLine.amount - participantAfterTaxTotal;
    console.log(`  参与方税后应付合计: ¥${participantAfterTaxTotal.toFixed(2)}`);
    console.log(`  差异: ¥${diff.toFixed(2)}`);
    if (Math.abs(diff) < 0.01) {
      console.log(`  ✅ 实付合计与参与方税后应付合计一致`);
    }
    if (hasDeduction) {
      console.log(`  ✅ 财务摘要已包含固定扣减项`);
    }
  }
}
console.log();

console.log('========== 示例执行完成 ==========');
console.log('\n已验证的功能点:');
console.log('✅ 严格数字校验 (NaN, Infinity, 精度, 空值)');
console.log('✅ 深拷贝数据保护 (参与方、订单、配置数组)');
console.log('✅ 批量确认入账 (成功/重复/已取消/失败/不存在分类)');
console.log('✅ 多维度对账 (参与方/角色/结算周期/状态分组)');
console.log('✅ 财务摘要文本生成');
console.log('✅ 金额合计与税额合计一致性校验');
console.log('✅ 审计日志记录 (操作人/时间/前后状态/备注)');
console.log('✅ 幂等批次号 (重复提交返回缓存结果)');
console.log('✅ 不存在订单状态 (NOT_FOUND 独立状态)');
console.log('✅ CSV 导出 (订单维度/参与方维度)');
console.log('✅ 空数据友好提示 (业务系统可直接展示)');
console.log('✅ 财务实付合计验证 (含固定扣减)');

