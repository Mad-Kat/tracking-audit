const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export const toggleBtn = el<HTMLButtonElement>("toggleBtn");
export const exportBtn = el<HTMLButtonElement>("exportBtn");
export const clearBtn = el<HTMLButtonElement>("clearBtn");
export const totalCount = el("totalCount");
export const breakdownEl = el("breakdown");
export const diagEl = el("diag");
