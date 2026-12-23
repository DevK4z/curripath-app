export const GRAPH_FONT = '"Encode Sans Variable", "Segoe UI", system-ui, sans-serif';

/** Cytoscape vẽ trên canvas nên không đọc được biến CSS; các màu này khớp với globals.css. */
export const GRAPH_COLORS = {
  light: {
    paper: '#ffffff', ink: '#15251e', soft: '#66756c', line: '#8c9d94', faint: '#a9b8b0',
    done: '#1b4d3b', onDone: '#ffffff', open: '#1b4d3b',
    pre: '#8a5a00', preTint: '#fdf0c4', post: '#1f4fb8', postTint: '#e2eafb', red: '#bf2a24', redTint: '#fbe6e3',
  },
  dark: {
    paper: '#18352b', ink: '#eef3ea', soft: '#a0b6aa', line: '#5b8171', faint: '#42695a',
    done: '#d3e4d8', onDone: '#15251e', open: '#8fd0ae',
    pre: '#f4cf5a', preTint: '#4a4421', post: '#a5cbfa', postTint: '#254861', red: '#ff9d8f', redTint: '#55302b',
  },
} as const;
