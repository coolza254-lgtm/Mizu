import Svg, { Circle, Path, Rect } from 'react-native-svg';

type P = { size?: number; color?: string; filled?: boolean };

export const IconHome = ({ size = 26, color = '#000', filled }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M12 2.5 C12 2.5 5 10 5 14.5 A7 7 0 0 0 19 14.5 C19 10 12 2.5 12 2.5 Z" fill={filled ? color : 'none'} stroke={color} strokeWidth={2} strokeLinejoin="round" />
  </Svg>
);
export const IconStats = ({ size = 26, color = '#000', filled }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Rect x={3} y={12} width={4.5} height={9} rx={2} fill={filled ? color : 'none'} stroke={color} strokeWidth={2} />
    <Rect x={9.75} y={5} width={4.5} height={16} rx={2} fill={filled ? color : 'none'} stroke={color} strokeWidth={2} />
    <Rect x={16.5} y={9} width={4.5} height={12} rx={2} fill={filled ? color : 'none'} stroke={color} strokeWidth={2} />
  </Svg>
);
export const IconBottle = ({ size = 26, color = '#000', filled }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Rect x={9} y={1.5} width={6} height={3} rx={1} fill={color} />
    <Rect x={6} y={5.5} width={12} height={17} rx={4} fill={filled ? color : 'none'} stroke={color} strokeWidth={2} />
    <Path d="M6.5 13 Q9 11.5 12 13 T17.5 13" stroke={filled ? '#fff' : color} strokeWidth={1.8} fill="none" />
  </Svg>
);
export const IconGear = ({ size = 26, color = '#000', filled }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      d="M12 2 l2 2.6 3.2-.6 .8 3.1 3 1.4 -1.2 3 1.2 3 -3 1.4 -.8 3.1 -3.2-.6 L12 22 l-2-2.6 -3.2.6 -.8-3.1 -3-1.4 1.2-3 -1.2-3 3-1.4 .8-3.1 3.2.6 Z"
      fill={filled ? color : 'none'}
      stroke={color}
      strokeWidth={1.8}
      strokeLinejoin="round"
    />
    <Circle cx={12} cy={12} r={3.2} fill={filled ? '#fff' : 'none'} stroke={filled ? '#fff' : color} strokeWidth={1.8} />
  </Svg>
);
export const IconScale = ({ size = 28, color = '#fff' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M4 4 H20 M12 4 V7" stroke={color} strokeWidth={2} strokeLinecap="round" />
    <Path d="M7 7 H17 L20.5 19 a1.6 1.6 0 0 1 -1.5 2 H5 a1.6 1.6 0 0 1 -1.5 -2 Z" stroke={color} strokeWidth={2} strokeLinejoin="round" fill="none" />
    <Circle cx={12} cy={14} r={3.6} stroke={color} strokeWidth={1.8} fill="none" />
    <Path d="M12 14 L13.4 12.4" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
  </Svg>
);
export const IconFill = ({ size = 28, color = '#fff' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M12 3 C12 3 6 9.5 6 13.5 A6 6 0 0 0 18 13.5 C18 9.5 12 3 12 3 Z" stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
    <Path d="M12 10.5 V16.5 M9 13.5 H15" stroke={color} strokeWidth={2} strokeLinecap="round" />
  </Svg>
);
export const IconUndo = ({ size = 18, color = '#fff' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M9 7 L4 12 L9 17" stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M4 12 H14 a6 6 0 0 1 0 12" stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" transform="translate(0 -3)" />
  </Svg>
);
export const IconClose = ({ size = 22, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M6 6 L18 18 M18 6 L6 18" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
  </Svg>
);
export const IconChevron = ({ size = 20, color = '#000', dir = 'right' }: P & { dir?: 'left' | 'right' | 'down' }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" style={{ transform: [{ rotate: dir === 'left' ? '180deg' : dir === 'down' ? '90deg' : '0deg' }] }}>
    <Path d="M9 5 L16 12 L9 19" stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);
export const IconPlus = ({ size = 20, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M12 5 V19 M5 12 H19" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
  </Svg>
);
export const IconBell = ({ size = 18, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M6 16 V11 a6 6 0 0 1 12 0 V16 L20 18 H4 Z" stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
    <Path d="M10 21 a2 2 0 0 0 4 0" stroke={color} strokeWidth={2} fill="none" />
  </Svg>
);
export const IconCamera = ({ size = 20, color = '#000' }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M4 8.5 a2 2 0 0 1 2 -2 H8.2 L9.7 4.5 H14.3 L15.8 6.5 H18 a2 2 0 0 1 2 2 V17.5 a2 2 0 0 1 -2 2 H6 a2 2 0 0 1 -2 -2 Z" stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
    <Circle cx={12} cy={13} r={3.4} stroke={color} strokeWidth={2} fill="none" />
  </Svg>
);
export const IconBolt = ({ size = 20, color = '#000', filled }: P) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path d="M13.5 2.5 L5.5 13 H11.5 L10.5 21.5 L18.5 11 H12.5 Z" stroke={color} strokeWidth={2} fill={filled ? color : 'none'} strokeLinejoin="round" />
  </Svg>
);
