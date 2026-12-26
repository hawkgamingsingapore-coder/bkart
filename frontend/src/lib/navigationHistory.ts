const NAV_STACK_KEY = "bkart_nav_stack_v1";
const MAX_STACK = 30;

let memoryStack: string[] = [];

function readStack(): string[] {
  if (typeof window === "undefined") return memoryStack;
  try {
    const raw = window.sessionStorage.getItem(NAV_STACK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryStack = parsed.filter((x): x is string => typeof x === "string");
      }
    }
  } catch {
    // ignore storage errors
  }
  return memoryStack;
}

function writeStack(stack: string[]): void {
  const trimmed = stack.slice(-MAX_STACK);
  memoryStack = trimmed;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(NAV_STACK_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

export function getCurrentRouteKey(): string {
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}`;
}

export function recordInternalRoute(route: string): void {
  if (!route) return;
  const stack = [...readStack()];
  if (stack.length === 0) {
    writeStack([route]);
    return;
  }
  const top = stack[stack.length - 1];
  if (top === route) return;

  // If browser navigated back to the immediately preceding internal page, pop top
  if (stack.length >= 2 && stack[stack.length - 2] === route) {
    stack.pop();
    writeStack(stack);
    return;
  }

  stack.push(route);
  writeStack(stack);
}

export function popInternalRoute(): void {
  const stack = [...readStack()];
  if (stack.length > 1) {
    stack.pop();
    writeStack(stack);
  }
}

export function getPreviousInternalRoute(): string | null {
  const stack = readStack();
  if (stack.length >= 2) {
    return stack[stack.length - 2] ?? null;
  }
  return null;
}

export function canGoBackInternally(): boolean {
  if (typeof window === "undefined") return false;
  const stack = readStack();
  if (stack.length > 1 && window.history.length > 1) {
    return true;
  }
  // Fallback when page was reloaded or hard-navigated from another B Kart page in the same origin
  if (stack.length <= 1 && window.history.length > 1 && document.referrer) {
    try {
      const refUrl = new URL(document.referrer);
      if (
        refUrl.origin === window.location.origin &&
        `${refUrl.pathname}${refUrl.search}` !== getCurrentRouteKey()
      ) {
        return true;
      }
    } catch {
      // ignore invalid referrer
    }
  }
  return false;
}
