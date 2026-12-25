import { AnswerEffectForm, SquishForm, VoiceShapeForm } from "@/components/settings/AnswerEffectForm";
import { ThemeForm } from "@/components/settings/ThemeForm";
import { TypingForm } from "@/components/settings/TypingForm";
import { WallpaperForm } from "@/components/settings/WallpaperForm";
import { getBranding, requireUser } from "@/lib/server";

export default async function AppearancePage() {
  const [user, branding] = await Promise.all([requireUser("/settings/appearance"), getBranding()]);
  return (
    <div className="space-y-8">
      <ThemeForm initial={user.theme} workspace={branding.theme} locked={branding.themeLocked} />
      <WallpaperForm initial={user.wallpaper} locked={branding.themeLocked} />
      <AnswerEffectForm />
      <SquishForm />
      <VoiceShapeForm />
      <TypingForm />
    </div>
  );
}
