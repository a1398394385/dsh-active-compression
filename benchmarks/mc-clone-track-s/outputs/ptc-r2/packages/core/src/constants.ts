// 全局尺度、刻率与交互常量唯一真源（世界/渲染/物理均须从此处导入）。

export const TICK_RATE = 20;
export const TICK_MS = 50;
export const MAX_TICKS_PER_UPDATE = 5;

export const SECTION_SIZE = 16;
export const CHUNK_SIZE = 16;
export const WORLD_MIN_Y = -64;
export const WORLD_MAX_Y = 320;
export const WORLD_HEIGHT = 384;
export const SECTION_COUNT = 24;
export const SECTION_VOLUME = SECTION_SIZE * SECTION_SIZE * SECTION_SIZE;
export const LIGHT_SECTION_BYTES = SECTION_VOLUME / 2;
export const HORIZONTAL_CHUNK_AREA = 256;
export const BIOME_RES = 4;
export const LIGHT_MAX = 15;
export const SEA_LEVEL = 63;
export const LAVA_LEVEL = -48;
export const AQUIFER_LEVEL = -24;
export const CANYON_DEPTH_SCALE = 320;
export const REGION_SIZE = 32;
export const DAY_LENGTH = 24000;

export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_DEPTH = 0.6;
export const PLAYER_EYE_HEIGHT = 1.62;
export const PLAYER_REACH_SURVIVAL = 4.5;
export const PLAYER_REACH_CREATIVE = 5.0;
export const MAX_STACK = 64;
export const MAX_STACK_16 = 16;
export const MAX_STACK_1 = 1;

export const GRAVITY = 0.08;
export const JUMP_VELOCITY = 0.42;
export const TERMINAL_VELOCITY = 78.4;
export const WALK_SPEED = 4.317;
export const SPRINT_SPEED = 5.612;
export const SNEAK_SPEED = 1.295;

export const MIN_RENDER_DISTANCE = 2;
export const MAX_RENDER_DISTANCE = 32;
export const DEFAULT_RENDER_DISTANCE = 8;
export const MIN_FOV = 30;
export const MAX_FOV = 120;
export const DEFAULT_FOV = 70;
export const MIN_GUI_SCALE = 1;
export const MAX_GUI_SCALE = 4;
export const DEFAULT_GUI_SCALE = 2;
export const MIN_SENSITIVITY = 0.05;
export const MAX_SENSITIVITY = 5;
export const MESH_UPLOAD_BUDGET = 3;