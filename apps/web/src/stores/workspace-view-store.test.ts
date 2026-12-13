import { describe, expect, it } from 'vitest';
import {
  isValidAguiUrl,
  isWorkspaceFont,
  sanitizeWorkspaceView,
  workspaceViewDefaults,
} from './workspace-view-store';

describe('workspace-view-store', () => {
  it('matches Pooka single-base typography and layout defaults', () => {
    expect(workspaceViewDefaults.baseSize).toBe(12);
    expect(workspaceViewDefaults.chatLineHeight).toBe(145);
    expect(workspaceViewDefaults.readingWidth).toBe(960);
    expect(workspaceViewDefaults.roomWidth).toBe(240);
    expect(workspaceViewDefaults.density).toBe(32);
    expect(workspaceViewDefaults.uiScale).toBe(100);
  });

  it('clamps numeric values to safe Pooka ranges and validates custom font names', () => {
    const sanitized = sanitizeWorkspaceView({
      baseSize: 99,
      chatLineHeight: 50,
      uiScale: 500,
      roomWidth: 40,
      density: 120,
      readingWidth: 3000,
      uiFont: 'IBM Plex Sans KR',
    });

    expect(sanitized.baseSize).toBe(20);
    expect(sanitized.chatLineHeight).toBe(110);
    expect(sanitized.uiScale).toBe(200);
    expect(sanitized.roomWidth).toBe(160);
    expect(sanitized.density).toBe(64);
    expect(sanitized.readingWidth).toBe(1440);
    expect(sanitized.uiFont).toBe('IBM Plex Sans KR');

    expect(isWorkspaceFont('Georgia')).toBe(true);
    expect(isWorkspaceFont('bad; color: red')).toBe(false);
    expect(isWorkspaceFont('bad\tfont')).toBe(false);
    expect(isWorkspaceFont('')).toBe(false);

    expect(isValidAguiUrl('/api/ag-ui')).toBe(true);
    expect(isValidAguiUrl('https://agent.example.com/ag-ui')).toBe(true);
    expect(isValidAguiUrl('javascript:alert(1)')).toBe(false);
    expect(isValidAguiUrl('//evil.example/ag-ui')).toBe(false);
    expect(isValidAguiUrl('/\\evil.example/ag-ui')).toBe(false);
    expect(isValidAguiUrl('/\\user:secret@evil.example/ag-ui')).toBe(false);
    expect(isValidAguiUrl('https://user:secret@agent.example.com/ag-ui')).toBe(
      false,
    );
  });

  it('keeps a known tone and falls back to natural for anything else', () => {
    expect(workspaceViewDefaults.tone).toBe('natural');
    expect(sanitizeWorkspaceView({ tone: 'warm' }).tone).toBe('warm');
    expect(sanitizeWorkspaceView({ tone: 'sepia' }).tone).toBe('natural');
    expect(sanitizeWorkspaceView({ tone: 'constructor' }).tone).toBe('natural');
  });
});
