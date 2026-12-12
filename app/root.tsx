import {
  Links,
  type LinksFunction,
  LoaderFunctionArgs,
  Meta,
  MetaFunction,
  Outlet,
  Scripts,
  ScrollRestoration,
  type ShouldRevalidateFunctionArgs,
  data,
  isRouteErrorResponse,
  useLoaderData,
} from "react-router";

import interItalic from "/fonts/Inter/Inter-Italic-VariableFont_opsz,wght.ttf";
import interRegular from "/fonts/Inter/Inter-VariableFont_opsz,wght.ttf";

import instrumentSansItalic from "/fonts/InstrumentSans/InstrumentSans-Italic-VariableFont_wdth,wght.ttf";
import instrumentSansRegular from "/fonts/InstrumentSans/InstrumentSans-VariableFont_wdth,wght.ttf";

import instrumentSerifItalic from "/fonts/InstrumentSerif/InstrumentSerif-Italic.ttf";
import instrumentSerifRegular from "/fonts/InstrumentSerif/InstrumentSerif-Regular.ttf";

import spaceMonoBold from "/fonts/SpaceMono/SpaceMono-Bold.ttf";
import spaceMonoBoldItalic from "/fonts/SpaceMono/SpaceMono-BoldItalic.ttf";
import spaceMonoItalic from "/fonts/SpaceMono/SpaceMono-Italic.ttf";
import spaceMonoRegular from "/fonts/SpaceMono/SpaceMono-Regular.ttf";

import { buttonVariants } from "./components/atoms/button";
import { Toaster } from "./components/atoms/toaster";
import { AppShell } from "./components/organisms/app-shell";
import { getUserId } from "./lib/auth/auth.server";
import { getHints } from "./lib/client-hints";
import { getTheme } from "./lib/theme.server";
import "./tailwind.css";

export const meta: MetaFunction = () => {
  return [
    {
      title: `ROMSTHO${process.env.NODE_ENV == "development" ? ":DEV" : ""}`,
    },
    { name: "description", content: "Your personal ROM collection manager" },
    { name: "theme-color", content: "#000000" },
    {
      name: "viewport",
      content: "width=device-width,initial-scale=1,viewport-fit=cover",
    },
    { name: "mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-status-bar-style", content: "black" },
    { name: "apple-mobile-web-app-title", content: "ROMSTHO" },
  ];
};

export let links: LinksFunction = () => [
  { rel: "manifest", href: "/manifest.json" },
  {
    rel: "apple-touch-icon",
    sizes: "192x192",
    href: "/icons/icon-192x192.png",
  },
  {
    rel: "apple-touch-icon",
    sizes: "512x512",
    href: "/icons/icon-512x512.png",
  },
  {
    rel: "preload",
    href: interRegular,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: interItalic,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: instrumentSansRegular,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: instrumentSansItalic,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: instrumentSerifRegular,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: instrumentSerifItalic,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: spaceMonoRegular,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: spaceMonoBold,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: spaceMonoItalic,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
  {
    rel: "preload",
    href: spaceMonoBoldItalic,
    as: "font",
    type: "font/ttf",
    crossOrigin: "anonymous",
  },
];

export async function loader({ request }: LoaderFunctionArgs) {
  return data({
    viewerId: await getUserId(request),
    requestInfo: {
      hints: getHints(request),
      userPrefs: {
        theme: getTheme(request),
      },
    },
  });
}

/** The offline page must keep working with nobody there to answer. */
export function shouldRevalidate({
  nextUrl,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  return nextUrl.pathname === "/offline" ? false : defaultShouldRevalidate;
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full w-full dark select-none">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="h-full w-full">
        {children}
        <Toaster />
        <ScrollRestoration
          getKey={(location) => {
            return location.pathname;
          }}
        />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  let { viewerId } = useLoaderData<typeof loader>();
  return (
    <>
      <AppShell viewerId={viewerId} />
      <Outlet />
    </>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  // following a link while the connection is gone fails like this
  let isUnreachable = error instanceof TypeError;
  let detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "Something went wrong.";
  return (
    <main className="grid min-h-full place-content-center gap-6 bg-black p-6 text-center text-white">
      <h1 className="font-serif text-5xl">
        {isUnreachable ? "Can't reach the server" : "That didn't work"}
      </h1>
      <p className="text-white/70">
        {isUnreachable
          ? "Games you took offline still play, and your saves are safe."
          : detail}
      </p>
      {/* real page loads: the router may be what broke */}
      <div className="flex justify-center gap-3">
        <a href="/offline" className={buttonVariants()}>
          Games on this device
        </a>
        <a
          href="/explore"
          className={buttonVariants({ variant: "secondary" })}
        >
          Go to the library
        </a>
      </div>
    </main>
  );
}
