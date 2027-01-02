import * as React from "react";
import { cn } from "@/lib/utils";

// 原生 <progress>：自带 progressbar 语义，不需要行内样式。
function Progress({ className, ...props }: React.ComponentProps<"progress">) {
  return <progress data-slot="progress" className={cn("h-2 w-full accent-primary", className)} {...props} />;
}

export { Progress };
