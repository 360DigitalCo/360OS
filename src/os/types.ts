export interface OSUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface AppDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  version: string;
  kind: "builtin" | "wasm";
  availability: "available" | "coming-soon";
  launchable: boolean;
}
