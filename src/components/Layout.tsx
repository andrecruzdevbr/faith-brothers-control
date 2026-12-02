import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { AuthActions } from "@/components/AuthActions";
import { Outlet } from "react-router-dom";
import { Menu } from "lucide-react";

export function Layout() {
  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full">
        <AppSidebar />
        <div className="flex-1 flex flex-col min-w-0">
          <header className="min-h-14 h-auto flex items-center border-b border-border px-3 sm:px-4 py-2 bg-card/50 backdrop-blur-sm sticky top-0 z-10 gap-3 pt-[max(0.5rem,env(safe-area-inset-top))]">
            <SidebarTrigger className="text-muted-foreground hover:text-foreground">
              <Menu className="h-5 w-5" />
            </SidebarTrigger>
            <span className="text-xs text-muted-foreground font-body hidden md:block">
              Faith Brothers Control
            </span>
            <AuthActions />
          </header>
          <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto w-full max-w-[1600px] min-w-0">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
