import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AutoRedirect } from "../src/routes/AutoRedirect";

const { isMobileDeviceMock } = vi.hoisted(() => ({ isMobileDeviceMock: vi.fn() }));
vi.mock("../src/utils/deviceDetection", () => ({
  isMobileDevice: isMobileDeviceMock,
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<AutoRedirect />} />
        <Route path="/host" element={<div>host screen</div>} />
        <Route path="/play" element={<div>play screen</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AutoRedirect", () => {
  it("sends mobile devices to /play", async () => {
    isMobileDeviceMock.mockReturnValue(true);
    renderAt("/");
    expect(await screen.findByText("play screen")).toBeInTheDocument();
  });

  it("sends everything else to /host", async () => {
    isMobileDeviceMock.mockReturnValue(false);
    renderAt("/");
    expect(await screen.findByText("host screen")).toBeInTheDocument();
  });
});
