import { RowSelection } from './shared/row-selection';

describe('selected row', () => {
  it('is lime while open, fades for 0.9 s after closing, and switches rows', () => {
    vi.useFakeTimers();
    const s = new RowSelection();
    s.select('a');
    expect(s.st('a')).toBe('on');
    s.select('b');
    expect([s.st('a'), s.st('b')]).toEqual(['fade', 'on']);
    s.clear();
    expect(s.st('b')).toBe('fade');
    vi.advanceTimersByTime(899);
    expect(s.st('b')).toBe('fade');
    vi.advanceTimersByTime(1);
    expect([s.st('a'), s.st('b')]).toEqual([null, null]);
    vi.useRealTimers();
  });
});
