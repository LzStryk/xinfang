import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

function MediaApp(): React.JSX.Element {
  const params = new URLSearchParams(location.search);
  const src = params.get("src") ?? "";
  const kind = params.get("kind") === "video" ? "video" : "image";
  const name = params.get("name") ?? "媒体预览";
  const [error, setError] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = `${name} - 心房`;
    document.getElementById("mediaName")!.textContent = name;
  }, [name]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !src) return;
    stage.innerHTML = "";
    if (kind === "video") {
      const video = document.createElement("video");
      video.src = src;
      video.controls = true;
      video.autoplay = true;
      video.loop = true;
      video.playsInline = true;
      video.addEventListener("error", () => setError("视频加载失败，文件可能已被移动或格式不受支持。"));
      stage.appendChild(video);
      void video.play().catch(() => {});
    } else {
      const image = document.createElement("img");
      image.src = src;
      image.alt = name;
      image.addEventListener("error", () => setError("图片加载失败，文件可能已被移动或格式不受支持。"));
      stage.appendChild(image);
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") window.close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [kind, name, src]);

  return <>
    <div className="media-stage" ref={stageRef} />
    {error && <div className="media-error">{error}</div>}
  </>;
}

function mount(): void {
  const stage = document.getElementById("mediaStage");
  if (stage) {
    const root = document.createElement("div");
    root.id = "mediaRoot";
    root.style.cssText = "flex:1;min-height:0;display:flex;flex-direction:column;";
    stage.replaceWith(root);
    createRoot(root).render(<MediaApp />);
  }
}

document.getElementById("close")!.addEventListener("click", () => window.close());
document.getElementById("showFolder")!.addEventListener("click", () => {
  void window.tongpin.showMediaInFolder().catch(() => {});
});

mount();
