/** MediaPipe Hands 21 点标准连接关系 */
export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

export const FINGER_TIPS = [4, 8, 12, 16, 20];
export const FINGER_PIPS = [3, 6, 10, 14, 18];
export const WRIST = 0;
export const MIDDLE_MCP = 9;

/**
 * 每只手 42 维形状 + 2 位 presence + 4 维手腕位置（相对肩部）+ 1 位 bodyOk = 91 维
 * 位置用肩中点做原点、肩宽做尺度，与构图无关；没有人体时退回画面坐标。
 */
export const HAND_FEATURES = 42;
export const PRESENCE_OFFSET = HAND_FEATURES * 2; // 84, 85
export const POSITION_OFFSET = PRESENCE_OFFSET + 2; // 86..89
export const BODY_FLAG = POSITION_OFFSET + 4; // 90
export const FRAME_SIZE = BODY_FLAG + 1;

/** 掌长下限。手离镜头太远时掌长只有 0.004，归一化会把抖动放大几百倍 */
export const MIN_PALM_SCALE = 0.015;

export const SEGMENTER = {
  startEnergy: 0.012,
  stopEnergy: 0.005,
  stillMs: 550,
  minFrames: 5,
  maxFrames: 90,
};

export const CLASSIFIER = {
  minConfidence: 0.72,
  templateMinSimilarity: 0.86,
};
