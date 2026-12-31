import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "序流",
    short_name: "序流",
    description: "个人工作、学习与生活管理系统",
    start_url: "/",
    scope: "/",
    display: "standalone",
    icons: [
      { src: "/icons/xuliu-v1-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/xuliu-v1-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/xuliu-v1-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    launch_handler: { client_mode: "focus-existing" },
    protocol_handlers: [{ protocol: "web+xuliu", url: "/?widget-launch=%s" }],
    background_color: "#f4f6f2",
    theme_color: "#536b5e",
  };
}
