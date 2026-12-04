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
const _local = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _rot = new THREE.Quaternion();
const _scl = new THREE.Vector3();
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
  if (isIdentity) return;

  for (const b of vm.armBones) {
    _local.copy(b.parent ? b.parent.matrixWorld : IDENTITY).invert()
      .multiply(_globalPivot).multiply(b.matrixWorld);
    b.matrix.copy(_local);
    _local.decompose(_pos, _rot, _scl);
    b.position.copy(_pos);
    b.quaternion.copy(_rot);
    b.scale.copy(_scl);
  }
}
