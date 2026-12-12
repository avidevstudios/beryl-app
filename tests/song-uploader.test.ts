import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { calls, config, upload, destroy } = vi.hoisted(() => {
  const calls: string[] = [];
  return {
    calls,
    config: vi.fn((_opts: Record<string, unknown>) => { calls.push("config"); }),
    upload: vi.fn(async (_file: string, _opts: Record<string, unknown>) => {
      calls.push("upload");
      return { secure_url: "https://res.cloudinary.com/demo/video/upload/x.mp3", public_id: "beryl/songs/audio/x", duration: 42 };
    }),
    destroy: vi.fn(async (_id: string, _opts: Record<string, unknown>) => { calls.push("destroy"); return { result: "ok" }; }),
  };
});

vi.mock("cloudinary", () => ({ v2: { config, uploader: { upload, destroy }, utils: {}, api: {} } }));

import { cloudinarySongUploader } from "@/scripts/song-uploader";

const ENV = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "CLOUDINARY_URL"] as const;
const saved: Record<string, string | undefined> = {};

describe("song uploader (songs:import, songs:seed)", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.clearAllMocks();
    for (const k of ENV) saved[k] = process.env[k];
    delete process.env.CLOUDINARY_URL;
    process.env.CLOUDINARY_CLOUD_NAME = "demo-cloud";
    process.env.CLOUDINARY_API_KEY = "key-123";
    process.env.CLOUDINARY_API_SECRET = "secret-456";
  });
  afterEach(() => {
    for (const k of ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("configures Cloudinary from the three CLOUDINARY_* variables before uploading", async () => {
    const uploader = await cloudinarySongUploader();
    const res = await uploader.upload("song.mp3", "audio");
    expect(config).toHaveBeenCalledWith(expect.objectContaining({ cloud_name: "demo-cloud", api_key: "key-123", api_secret: "secret-456" }));
    expect(calls).toEqual(["config", "upload"]);
    expect(upload).toHaveBeenCalledWith("song.mp3", expect.objectContaining({ resource_type: "video", folder: "beryl/songs/audio" }));
    expect(res).toEqual({ url: "https://res.cloudinary.com/demo/video/upload/x.mp3", publicId: "beryl/songs/audio/x", durationSeconds: 42 });
  });

  it("puts covers in the image folder and configures before removing", async () => {
    const uploader = await cloudinarySongUploader();
    await uploader.upload("cover.png", "image");
    expect(upload).toHaveBeenCalledWith("cover.png", expect.objectContaining({ resource_type: "image", folder: "beryl/songs/covers" }));
    calls.length = 0;
    await uploader.remove("beryl/songs/covers/y", "image");
    expect(calls).toEqual(["config", "destroy"]);
    expect(destroy).toHaveBeenCalledWith("beryl/songs/covers/y", expect.objectContaining({ resource_type: "image" }));
  });

  it("can be made without credentials (dry run) and fails clearly only when it uploads", async () => {
    delete process.env.CLOUDINARY_API_KEY;
    const uploader = await cloudinarySongUploader();
    await expect(uploader.upload("song.mp3", "audio")).rejects.toThrow(/CLOUDINARY_API_KEY/);
    expect(upload).not.toHaveBeenCalled();
  });
});
