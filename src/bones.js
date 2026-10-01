export const BONE_GROUPS = [
  {
    label: '胴体',
    bones: [
      ['hips', '腰'],
      ['spine', '背骨'],
      ['chest', '胸'],
      ['upperChest', '上胸'],
      ['neck', '首'],
      ['head', '頭'],
      ['leftEye', '左目'],
      ['rightEye', '右目'],
      ['jaw', 'あご'],
    ],
  },
  {
    label: '左腕',
    bones: [
      ['leftShoulder', '左肩'],
      ['leftUpperArm', '左上腕'],
      ['leftLowerArm', '左前腕'],
      ['leftHand', '左手'],
    ],
  },
  {
    label: '右腕',
    bones: [
      ['rightShoulder', '右肩'],
      ['rightUpperArm', '右上腕'],
      ['rightLowerArm', '右前腕'],
      ['rightHand', '右手'],
    ],
  },
  {
    label: '左脚',
    bones: [
      ['leftUpperLeg', '左太もも'],
      ['leftLowerLeg', '左すね'],
      ['leftFoot', '左足'],
      ['leftToes', '左つま先'],
    ],
  },
  {
    label: '右脚',
    bones: [
      ['rightUpperLeg', '右太もも'],
      ['rightLowerLeg', '右すね'],
      ['rightFoot', '右足'],
      ['rightToes', '右つま先'],
    ],
  },
  {
    label: '左手の指',
    bones: fingerBones('left', '左'),
  },
  {
    label: '右手の指',
    bones: fingerBones('right', '右'),
  },
];

function fingerBones(side, sideLabel) {
  const fingers = [
    ['Thumb', '親指'],
    ['Index', '人差し指'],
    ['Middle', '中指'],
    ['Ring', '薬指'],
    ['Little', '小指'],
  ];
  const joints = [
    ['Metacarpal', '付け根'],
    ['Proximal', '第1関節'],
    ['Intermediate', '第2関節'],
    ['Distal', '第3関節'],
  ];

  return fingers.flatMap(([finger, fingerLabel]) =>
    joints
      .filter(([joint]) => !(finger === 'Thumb' && joint === 'Intermediate'))
      .map(([joint, jointLabel]) => [
        `${side}${finger}${joint}`,
        `${sideLabel}${fingerLabel} ${jointLabel}`,
      ]),
  );
}

export const BONE_LABELS = Object.fromEntries(
  BONE_GROUPS.flatMap((group) => group.bones),
);
