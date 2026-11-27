// แทน onclick="..." ของต้นฉบับด้วย data attribute: engine ดักจับคลิกที่ document
// แล้วเลือก [data-action] ที่ใกล้ที่สุด จากนั้นเรียก action ตามชื่อ พร้อม args จาก JSON.parse(data-args)
type ActionArg = string | number | boolean | null;

export type ActionProps = {
  'data-action': string;
  'data-args'?: string;
};

/** act('openModal', 'graphModal') → { 'data-action': 'openModal', 'data-args': '["graphModal"]' } */
export function act(name: string, ...args: ActionArg[]): ActionProps {
  return args.length > 0
    ? { 'data-action': name, 'data-args': JSON.stringify(args) }
    : { 'data-action': name };
}
