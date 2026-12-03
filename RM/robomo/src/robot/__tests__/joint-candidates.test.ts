import * as THREE from 'three';
import {
  JOINT_CANDIDATE_SCHEMA,
  JointCandidateError,
  inferJointCandidates,
  reviewJointCandidate,
  type JointCandidate,
  type JointCandidateObservation,
  type RevoluteJointCandidate,
} from '../joint-candidates';
import {
  createAmbiguousCandidateFixture,
  createCollinearPrismaticCandidateFixture,
  createHalfTurnCandidateFixture,
  createHingeCandidateFixture,
  createNoMotionCandidateFixture,
  createOccludedCandidateFixture,
  createOutlierCandidateFixture,
  createOvershootCandidateFixture,
  createPrismaticCandidateFixture,
  createPrismaticOutlierCandidateFixture,
} from '../joint-candidate-fixtures';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string): void {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}

function throwsCode(action: () => unknown, code: string, message: string): void {
  try {
    action();
    assert(false, message);
  } catch (error) {
    assert(error instanceof JointCandidateError && error.code === code, message);
  }
}

function axisErrorDegrees(candidate: JointCandidate, truth: THREE.Vector3): number {
  const axis = new THREE.Vector3(...candidate.axis);
  return Math.acos(THREE.MathUtils.clamp(Math.abs(axis.dot(truth.clone().normalize())), 0, 1)) * 180 / Math.PI;
}

console.log('[1] 带噪声门铰链：轴、枢轴、行程与重投影');
{
  const fixture = createHingeCandidateFixture();
  const result = inferJointCandidates(fixture.observation, fixture.options);
  const candidate = result.candidates.find(item => item.type === 'revolute') as RevoluteJointCandidate | undefined;
  assert(result.schema === JOINT_CANDIDATE_SCHEMA && result.success && result.status === 'inferred', '门铰链输出独立 schema 与单一推断结果');
  assert(result.candidates.length === 1 && candidate !== undefined, '大角度旋转不被误判为滑动');
  assert(candidate !== undefined && axisErrorDegrees(candidate, new THREE.Vector3(0, 1, 0)) < 0.2, '旋转轴方向误差小于 0.2°');
  assert(candidate !== undefined && candidate.pivotConstraint === 'stationary-point' && candidate.stationaryPointId === 'point-0', '静止观测点被用作枢轴锚点');
  assert(candidate !== undefined && !candidate.pivotLineUnobservable, '枢轴锚点存在时不再声称枢轴线完全不可观测');
  assert(candidate !== undefined && new THREE.Vector3(...candidate.pivot).distanceTo(new THREE.Vector3(...fixture.truth.pivot!)) < 0.001, '枢轴距离误差小于 1 mm');
  assert(candidate !== undefined && Math.abs(candidate.range.lower) < 0.005 && Math.abs(candidate.range.upper - 0.7) < 0.005, '观测旋转区间接近真实 0–0.7 rad');
  assert(candidate !== undefined && candidate.fit.rmseMetres < 0.001, '门铰链世界坐标拟合 RMSE 小于 1 mm');
  assert(candidate !== undefined && candidate.reprojection !== undefined && candidate.reprojection.projectedSamples === 36, '重投影覆盖 12 点 × 3 帧');
  assert(candidate !== undefined && candidate.reprojection !== undefined && candidate.reprojection.rmsePixels < 1, '门铰链重投影 RMSE 小于 1 像素');
  assert(candidate !== undefined && candidate.axisSignAmbiguous && candidate.uncertainties.includes('axis-sign'), '轴线符号歧义被显式保留');
  assert(result.realImageInference === false && result.candidates.every(item => !item.executionReady && !item.engineeringValidation), '候选不冒充图像推断或可执行工程资产');
}

console.log('[2] 带噪声滑轨：轴、原点线与米制行程');
{
  const fixture = createPrismaticCandidateFixture();
  const result = inferJointCandidates(fixture.observation, fixture.options);
  const candidate = result.candidates[0];
  assert(result.success && result.status === 'inferred' && result.candidates.length === 1 && candidate?.type === 'prismatic', '滑轨输出单一滑动候选');
  assert(candidate !== undefined && axisErrorDegrees(candidate, new THREE.Vector3(0, 0, 1)) < 0.2, '滑动轴方向误差小于 0.2°');
  assert(candidate !== undefined && candidate.range.unit === 'm' && candidate.range.observedOnly, '滑动行程使用米制且只代表观测区间');
  assert(candidate !== undefined && Math.abs(candidate.range.lower) < 0.002 && Math.abs(candidate.range.upper - 0.16) < 0.002, '滑动观测区间接近真实 0–0.16 m');
  assert(candidate !== undefined && candidate.type === 'prismatic' && candidate.jointOriginLineUnobservable && candidate.uncertainties.includes('joint-origin-line'), '滑动原点沿轴位置不可观测的事实被保留');
  assert(candidate !== undefined && candidate.fit.rmseMetres < 0.001, '滑轨世界坐标拟合 RMSE 小于 1 mm');
  assert(candidate !== undefined && candidate.reprojection !== undefined && candidate.reprojection.rmsePixels < 1, '滑轨重投影 RMSE 小于 1 像素');
}

console.log('[3] 低运动观测保留多个可行模型');
{
  const fixture = createAmbiguousCandidateFixture();
  const result = inferJointCandidates(fixture.observation, fixture.options);
  assert(result.success && result.status === 'ambiguous', '低运动与宽容差产生歧义状态而非假唯一解');
  assert(result.candidates.length === 2 && result.candidates.some(item => item.type === 'revolute') && result.candidates.some(item => item.type === 'prismatic'), '旋转与滑动候选均被保留');
  assert(result.limitations.some(item => item.includes('必须人工确认')), '歧义结果要求人工确认或补充证据');
}

console.log('[4] 单点离群与遮挡对应点');
{
  const outlierFixture = createOutlierCandidateFixture();
  const outlierResult = inferJointCandidates(outlierFixture.observation, outlierFixture.options);
  const outlierCandidate = outlierResult.candidates[0];
  assert(outlierResult.success && outlierCandidate !== undefined, '单个离群点不会使整段铰链推断失败');
  assert(outlierCandidate?.fit.outlierPointIds.includes('point-5') === true, '离群点被排除并保留身份');
  assert(outlierCandidate !== undefined && axisErrorDegrees(outlierCandidate, new THREE.Vector3(0, 1, 0)) < 0.5, '排除离群点后旋转轴仍准确');

  const occludedFixture = createOccludedCandidateFixture();
  const occludedResult = inferJointCandidates(occludedFixture.observation, occludedFixture.options);
  assert(occludedResult.success && occludedResult.observation.commonPointCount === 11, '一帧缺一个对应点时使用稳定交集继续推断');
  assert(occludedResult.observation.droppedPointIds.includes('point-4'), '被遮挡点身份进入丢弃记录');
}

console.log('[5] 无运动、半圈与输入边界失败');
{
  const noMotion = createNoMotionCandidateFixture();
  const noMotionResult = inferJointCandidates(noMotion.observation, noMotion.options);
  assert(!noMotionResult.success && noMotionResult.failures[0]?.code === 'no-motion', '静态非共线点云返回 no-motion');

  const halfTurn = createHalfTurnCandidateFixture();
  const halfTurnResult = inferJointCandidates(halfTurn.observation, halfTurn.options);
  assert(!halfTurnResult.success && halfTurnResult.failures[0]?.code === 'no-plausible-candidate', '恰好半圈且无中间帧时拒绝伪造旋转轴');

  const malformed = createHingeCandidateFixture();
  malformed.observation.frames[1].timeSeconds = 0;
  throwsCode(() => inferJointCandidates(malformed.observation, malformed.options), 'invalid-observation', '重复或倒退帧时间被拒绝');

  const badCamera = createHingeCandidateFixture();
  badCamera.observation.camera!.verticalFovDegrees = 0;
  throwsCode(() => inferJointCandidates(badCamera.observation, badCamera.options), 'invalid-camera', '非法相机 FOV 被拒绝');

  const tooFew = createHingeCandidateFixture();
  tooFew.observation.frames.forEach(frame => { frame.points = frame.points.slice(0, 3); });
  const tooFewResult = inferJointCandidates(tooFew.observation, tooFew.options);
  assert(!tooFewResult.success && tooFewResult.failures[0]?.code === 'insufficient-points', '共同点不足返回结构化失败');
}

console.log('[6] 确认记录、不可变快照与确定性');
{
  const fixture = createHingeCandidateFixture();
  const result = inferJointCandidates(fixture.observation, fixture.options);
  const candidateId = result.candidates[0].id;
  const reviewed = reviewJointCandidate(result, candidateId, {
    status: 'confirmed',
    reviewer: 'synthetic-reviewer',
    note: '只确认运动学候选，不授予执行能力',
    decidedAt: '2026-11-26T19:50:00.000Z',
  });
  assert(reviewed.candidates[0].confirmation.status === 'confirmed', '人工确认记录写入候选');
  assert(result.candidates[0].confirmation.status === 'unconfirmed', '确认函数不修改原报告');
  assert(reviewed.candidates[0].executionReady === false && reviewed.candidates[0].engineeringValidation === false, '人工确认不会把候选升级为工程执行资产');
  throwsCode(() => reviewJointCandidate(reviewed, candidateId, {
    status: 'rejected', reviewer: 'other', decidedAt: '2026-11-26T19:51:00.000Z',
  }), 'candidate-already-reviewed', '已确认候选不能被静默改写');
  throwsCode(() => reviewJointCandidate(result, candidateId, {
    status: 'confirmed', reviewer: ' ', decidedAt: '2026-11-26T19:51:00.000Z',
  }), 'invalid-confirmation', '空白确认人被拒绝');
  throwsCode(() => reviewJointCandidate(result, 'missing', {
    status: 'confirmed', reviewer: 'reviewer', decidedAt: '2026-11-26T19:51:00.000Z',
  }), 'unknown-candidate', '不存在的候选 ID 被拒绝');

  const second = inferJointCandidates(fixture.observation, fixture.options);
  assert(JSON.stringify(result) === JSON.stringify(second), '相同观测与参数产生逐字节一致报告');
}

console.log('[7] 角度投影、轨迹试转与观测边界');
{
  const fixture = createHingeCandidateFixture();
  const before = JSON.stringify(fixture.observation);
  const result = inferJointCandidates(fixture.observation, fixture.options);
  const candidate = result.candidates[0] as RevoluteJointCandidate;
  const axis = new THREE.Vector3(...candidate.axis);
  const pivot = new THREE.Vector3(...candidate.pivot);
  const replayErrors = fixture.observation.frames.flatMap((frame, frameIndex) => frame.points.map(point => {
    const rest = new THREE.Vector3(...fixture.observation.frames[0].points.find(item => item.id === point.id)!.position);
    const predicted = rest.clone().sub(pivot).applyAxisAngle(axis, candidate.samples[frameIndex].value).add(pivot);
    return predicted.distanceTo(new THREE.Vector3(...point.position));
  }));
  assert(Math.max(...replayErrors) < 0.001, '候选采样可逐帧试转且最大世界误差低于 1 mm');
  assert(JSON.stringify(fixture.observation) === before, '推断过程不修改调用方观测');

  const shifted = createHingeCandidateFixture();
  delete shifted.observation.camera;
  shifted.observation.frames.forEach(frame => frame.points.forEach(point => { point.position[1] += 10; }));
  const shiftedCandidate = inferJointCandidates(shifted.observation, shifted.options).candidates[0];
  assert(shiftedCandidate !== undefined && axisErrorDegrees(shiftedCandidate, new THREE.Vector3(0, 1, 0)) < 0.2
    && Math.abs(shiftedCandidate.range.upper - 0.7) < 0.005, '沿轴整体平移不污染旋转角度与轴线估计');

  const laterOnly = createHingeCandidateFixture();
  laterOnly.observation.frames[1].points.push({ id: 'late-only', position: [0.4, 0.5, 0.2] });
  const laterReport = inferJointCandidates(laterOnly.observation, laterOnly.options);
  assert(laterReport.observation.droppedPointIds.includes('late-only'), '后续帧新出现的点身份被记录而非静默吞掉');

  const lowConfidence = createHingeCandidateFixture();
  lowConfidence.observation.frames[2].points[3].confidence = 0.1;
  const confidenceReport = inferJointCandidates(lowConfidence.observation, { ...lowConfidence.options, minConfidence: 0.5 });
  assert(confidenceReport.observation.commonPointCount === 11 && confidenceReport.observation.droppedPointIds.includes('point-3'), '低置信对应点按阈值退出稳定交集');

  const singleHypothesis = inferJointCandidates(fixture.observation, { ...fixture.options, maxHypotheses: 1 });
  assert(singleHypothesis.schema === JOINT_CANDIDATE_SCHEMA
    && (singleHypothesis.success || singleHypothesis.failures.length > 0), '单假设模式返回结构化结果而不抛异常');

  const collinear = createCollinearPrismaticCandidateFixture();
  const collinearResult = inferJointCandidates(collinear.observation, collinear.options);
  assert(collinearResult.success && collinearResult.candidates[0]?.type === 'prismatic'
    && Math.abs(collinearResult.candidates[0].range.upper - 0.16) < 0.002, '共线点云仍可观测滑动轴与行程');

  throwsCode(() => inferJointCandidates(fixture.observation, { maxHypotheses: 1025 }), 'invalid-options', '过量假设上限被拒绝');
  const badSource = createHingeCandidateFixture();
  badSource.observation.source.trackingRef = 7 as never;
  throwsCode(() => inferJointCandidates(badSource.observation, badSource.options), 'invalid-observation', '畸形来源引用被拒绝');
  assert(JSON.parse(JSON.stringify(result)).candidates.length === 1, '报告可直接序列化并保留候选');
}

console.log('[8] 滑动离群、角度展开与重投影样本门');
{
  const oneOutlier = createPrismaticOutlierCandidateFixture();
  const oneResult = inferJointCandidates(oneOutlier.observation, oneOutlier.options);
  const oneCandidate = oneResult.candidates[0];
  assert(oneResult.success && oneCandidate?.type === 'prismatic', '单个滑动离群点不会使推断失败');
  assert(oneCandidate?.fit.outlierPointIds.length === 1 && oneCandidate.fit.outlierPointIds[0] === 'point-2'
    && oneCandidate.fit.inlierPointIds.includes('point-3') && oneCandidate.fit.inlierPointIds.includes('point-4'), '滑动离群筛选不移除后续正常点');
  assert(oneCandidate !== undefined && axisErrorDegrees(oneCandidate, new THREE.Vector3(0, 0, 1)) < 0.5
    && Math.abs(oneCandidate.range.upper - 0.16) < 0.002, '排除滑动离群点后轴与行程保持准确');

  const twoOutliers = createPrismaticOutlierCandidateFixture([2, 5]);
  const twoResult = inferJointCandidates(twoOutliers.observation, twoOutliers.options);
  assert(twoResult.success && twoResult.candidates[0]?.fit.outlierPointIds.length === 2, '两个滑动离群点仍保留足够内点完成推断');

  const overshoot = createOvershootCandidateFixture();
  const overshootResult = inferJointCandidates(overshoot.observation, overshoot.options);
  const overshootCandidate = overshootResult.candidates[0];
  assert(overshootResult.success && overshootCandidate?.type === 'revolute', '超过半圈的连续旋转不被主角度折叠误拒');
  assert(overshootCandidate !== undefined && Math.abs(overshootCandidate.range.upper - Math.PI * 4 / 3) < 0.005
    && overshootCandidate.samples[3].value > Math.PI, '相邻帧增量展开后保留 240° 累计行程');
  assert(overshootCandidate !== undefined && overshootCandidate.fit.rmseMetres < 0.001, '展开后的铰链轨迹仍满足世界残差门');

  const hinge = createHingeCandidateFixture();
  const hingeReport = inferJointCandidates(hinge.observation, hinge.options);
  const reprojection = hingeReport.candidates[0].reprojection;
  assert(reprojection !== undefined && reprojection.projectedSamples === 36 && reprojection.unprojectableSamples === 0
    && reprojection.rmsePixels < 1, '重投影门同时要求预期样本数与零不可投影样本');
}

console.log(`joint-candidates 回归通过（${passed} 项断言）`);
if (failed > 0 || passed < 45) process.exit(1);
