import * as THREE from 'three';

/**
 * 手臂姿态应用（握把师）。
 *
 * 背景：glb 里手臂蒙皮骨架与枪身共用同一套动画 clip，显示与糊屏已解决。
 * 本模块负责：
 * 1. 按 cfg.viewmodel.showArms 实时重放手臂蒙皮网格显隐；
 * 2. 把面板全局枢轴 armsOffset / armsRot / armsScale 叠加到骨架上。
 *
 * 实现要点：渲染器每帧会重算整棵场景树的 matrixWorld，直接预乘骨骼世界矩阵
 * 会被冲掉；因此面板枢轴必须落到骨骼局部变换（position / quaternion / scale），
 * 由 updateMatrixWorld 重新推回世界空间。
 *
 * 贴合度说明：本低模骨架的手臂弯折由 clip 作者指定，未做反向运动学（IK）。
 * 实测把掌心刚性钉到握把/护木锚点会把上臂-前臂拉直，观感反而不如 clip 原生
 * 姿态，故不内置锚点钉扎；精细对位继续走面板 armsOffset / armsRot / armsScale。
 * 换弹 / 冲刺状态本就由 clip 驱动，这里同样只套面板枢轴、不改骨架链。
 */

const _globalPivot = new THREE.Matrix4();
const _offset = new THREE.Vector3();
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _parentInv = new THREE.Matrix4();
const _local = new THREE.Matrix4();
const IDENTITY = new THREE.Matrix4();

/**
 * 每帧在 mixer.update 之后调用。
 * @param {object} vm loadWeaponModel 返回的实例
 * @param {object} cfg 调参配置（读 viewmodel.showArms / armsOffset / armsRot / armsScale）
 * @param {string} state 武器状态机状态：idle / ads / reload / sprint（当前仅用于留档扩展）
 */
export function applyArmsPose(vm, cfg, state) {
  const armsOn = cfg.viewmodel.showArms === true;
  if (vm.armsMeshes) for (const m of vm.armsMeshes) m.visible = armsOn;
  if (!armsOn || !vm.armBones || !vm.armBones.length) return;
  void state;

  const vmCfg = cfg.viewmodel;
  _offset.fromArray(vmCfg.armsOffset || [0, 0, 0]);
  _euler.set(...(vmCfg.armsRot || [0, 0, 0]));
  _quat.setFromEuler(_euler);
  _scale.setScalar(vmCfg.armsScale ?? 1);
  _globalPivot.compose(_offset, _quat, _scale);

  // 枢轴为单位阵时不回写骨骼：mixer 输出原样保留。骨骼局部可能带剪切分量，
  // 逐帧 decompose 再重组会丢剪切、把低模手臂撑变形，故中性路径完全不碰骨架。
  const e = _globalPivot.elements;
  const isIdentity = Math.abs(e[0]-1)<1e-6 && Math.abs(e[5]-1)<1e-6 && Math.abs(e[10]-1)<1e-6
    && Math.abs(e[12])<1e-6 && Math.abs(e[13])<1e-6 && Math.abs(e[14])<1e-6
    && Math.abs(e[1])<1e-6 && Math.abs(e[2])<1e-6 && Math.abs(e[4])<1e-6
    && Math.abs(e[6])<1e-6 && Math.abs(e[8])<1e-6 && Math.abs(e[9])<1e-6;

  // 中性路径先复位上一轮被锁住矩阵的骨骼：恢复 matrixAutoUpdate，让 mixer 的
  // 局部 TRS 重新驱动矩阵；否则矩阵停留在上一帧的枢轴姿态上，骨架会被冻结。
  if (isIdentity) {
    for (const b of vm.armBones) {
      if (b.matrixAutoUpdate === false) {
        b.matrixAutoUpdate = true;
        b.updateMatrix();
      }
    }
    return;
  }

  // armBones 子树的根骨骼：父节点不在手臂骨骼集合内。整体枢轴只套在这些根骨骼上，
  // 子骨骼随父级世界矩阵自然跟随；不再对每根骨骼重复套同一枢轴，避免父骨套一次、
  // 子骨再基于含父变换的世界矩阵套一次的级联倍增。
  const armBoneSet = new Set(vm.armBones);
  const roots = vm.armBones.filter((b) => !b.parent || !armBoneSet.has(b.parent));

  // mixer.update 刚改写了骨骼局部 TRS，但 matrixWorld 还是上一帧遗留。先把当前
  // 局部变换整棵子树推到世界矩阵，保证下面的回写基于同一帧的正确世界矩阵。
  for (const b of roots) b.matrix.compose(b.position, b.quaternion, b.scale);
  vm.root.updateWorldMatrix(true, true);

  for (const b of roots) {
    // 新局部 = parentInv * P * W；直接保留完整 4×4 矩阵写回 b.matrix，不做
    // decompose（decompose 会丢掉局部基里可能存在的剪切分量）。matrixAutoUpdate
    // 置 false，避免渲染前的 updateMatrixWorld 用 TRS 把我们写好的矩阵冲掉；
    // 下一帧进入本函数时会先从 mixer 权威 TRS 重组局部基矩阵（见上）。
    _parentInv.copy(b.parent ? b.parent.matrixWorld : IDENTITY).invert();
    _local.copy(_parentInv).multiply(_globalPivot).multiply(b.matrixWorld);
    b.matrix.copy(_local);
    b.matrixAutoUpdate = false;
  }
}
