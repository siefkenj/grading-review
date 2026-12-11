import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./review.css";
import { startScrollGlow } from "./scroll-glow";

createRoot(document.getElementById("root")!).render(<App />);
startScrollGlow();
