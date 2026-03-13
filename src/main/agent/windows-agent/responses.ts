import type { ScreenshotPayload } from "../../../shared/types";
import type { ResponseInputItem } from "./types";

function screenshotMetadata(screenshot: ScreenshotPayload): Record<string, unknown> {
  return {
    width: screenshot.width,
    height: screenshot.height,
    left: screenshot.left,
    top: screenshot.top,
    mouseX: screenshot.mouseX,
    mouseY: screenshot.mouseY,
    relativeMouseX: screenshot.relativeMouseX,
    relativeMouseY: screenshot.relativeMouseY,
    activeWindowTitle: screenshot.activeWindowTitle,
    capturedAt: screenshot.capturedAt
  };
}

export function screenshotToResponsesInput(
  message: string,
  screenshot: ScreenshotPayload
): ResponseInputItem {
  return {
    role: "user",
    content: [
      {
        type: "input_text",
        text: `${message}\nScreenshot metadata: ${JSON.stringify(
          screenshotMetadata(screenshot)
        )}`
      },
      {
        type: "input_image",
        image_url: screenshot.dataUrl,
        detail: "high"
      }
    ]
  };
}

export function screenshotToChatMessage(
  message: string,
  screenshot: ScreenshotPayload
): Record<string, unknown> {
  return {
    role: "user",
    content: [
      {
        type: "text",
        text: `${message}\nScreenshot metadata: ${JSON.stringify(
          screenshotMetadata(screenshot)
        )}`
      },
      {
        type: "image_url",
        image_url: {
          url: screenshot.dataUrl
        }
      }
    ]
  };
}

export function buildFreshScreenshotMessage(
  toolName: string,
  screenshot: ScreenshotPayload
): string {
  const warning =
    screenshot.activeWindowTitle.includes("Windows Computer Agent") &&
    ["mouse_click", "mouse_move", "mouse_drag", "keyboard_type", "keyboard_shortcut"].includes(
      toolName
    )
      ? `\nWarning: the active window is still "${screenshot.activeWindowTitle}", so the previous action likely stayed inside the agent UI instead of the intended target app. Correct course before typing or clicking again.`
      : "";

  return `Fresh screenshot after ${toolName}.${warning}`;
}
