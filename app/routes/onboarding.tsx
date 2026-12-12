import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { RomUploader } from "@/components/organisms/rom-uploader";
import { requireUser } from "@/lib/auth/auth.server";
import { UserRoles } from "@/lib/auth/providers.server";
import { prisma } from "@/lib/prisma.server";
import { LoaderFunctionArgs, redirect } from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  let user = await requireUser(request);
  let settings = await prisma.settings.findFirst();
  if (settings?.onboardingComplete || user.roleId !== UserRoles.ADMIN)
    throw redirect("/explore");

  return null;
}

export default function Onboarding() {
  return (
    <main className="grid min-h-screen w-full place-items-center p-4">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle>Add your games</CardTitle>
          <CardDescription>
            They're copied to the server, so everyone here can borrow them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RomUploader />
        </CardContent>
      </Card>
    </main>
  );
}
