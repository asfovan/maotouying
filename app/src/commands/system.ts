import { invoke } from "@tauri-apps/api/core"

export async function getUserHome(): Promise<string> {
  return invoke<string>("get_user_home")
}
