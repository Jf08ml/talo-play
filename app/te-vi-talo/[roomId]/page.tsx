import TeviClient from "./TeviClient";
import { inviteMetadata } from "@/lib/inviteMetadata";

type Props = { params: Promise<{ roomId: string }> };

export async function generateMetadata({ params }: Props) {
  const { roomId } = await params;
  return inviteMetadata("tevi", roomId.toUpperCase());
}

export default async function TeviRoomPage({ params }: Props) {
  const { roomId } = await params;
  return <TeviClient roomId={roomId.toUpperCase()} />;
}
