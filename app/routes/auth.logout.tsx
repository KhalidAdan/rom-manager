import { signOut } from "@/lib/auth/session.server";
import { ActionFunctionArgs, LoaderFunctionArgs, redirect } from "react-router";

export async function action({ request }: ActionFunctionArgs) {
  return redirect("/authenticate", {
    headers: { "Set-Cookie": await signOut(request) },
  });
}

export async function loader({ request }: LoaderFunctionArgs) {
  return redirect("/authenticate", {
    headers: { "Set-Cookie": await signOut(request) },
  });
}
