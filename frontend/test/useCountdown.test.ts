import { describe, expect, it, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCountdown } from "../src/hooks/useCountdown";

describe("useCountdown", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null while there's no deadline to count down to", () => {
    const { result } = renderHook(() => useCountdown(null));
    expect(result.current).toBeNull();
  });

  it("counts down from the authoritative endsAt, recomputed rather than decremented", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:00.000Z"));
    const endsAt = new Date("2024-01-01T00:00:10.000Z").toISOString(); // 10s out

    const { result } = renderHook(() => useCountdown(endsAt));
    expect(result.current).toBe(10);

    act(() => vi.advanceTimersByTime(4000));
    expect(result.current).toBe(6);

    act(() => vi.advanceTimersByTime(10_000));
    expect(result.current).toBe(0); // never goes negative once the deadline's passed
  });

  it("resyncs immediately when a new endsAt comes in (e.g. the next turn starting)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:00.000Z"));
    const first = new Date("2024-01-01T00:00:05.000Z").toISOString();

    const { result, rerender } = renderHook(({ endsAt }) => useCountdown(endsAt), {
      initialProps: { endsAt: first as string | null },
    });
    expect(result.current).toBe(5);

    const second = new Date("2024-01-01T00:00:45.000Z").toISOString(); // a fresh 45s turn
    rerender({ endsAt: second });
    expect(result.current).toBe(45);
  });
});
