import { BadRequestException } from '@nestjs/common';
import { extname } from 'path';

const jpeg = Buffer.from([0xff, 0xd8, 0xff]);
const imageSignatures: ReadonlyMap<string, readonly Buffer[]> = new Map([
  ['.jpg', [jpeg]],
  ['.jpeg', [jpeg]],
  ['.png', [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]],
  ['.gif', [Buffer.from('GIF87a'), Buffer.from('GIF89a')]],
]);

export function validateImageSignature(file: Express.Multer.File): void {
  const extension = extname(file.originalname).toLowerCase();
  const { buffer } = file;
  const matches = extension === '.webp'
    ? buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP'
    : imageSignatures.get(extension)?.some(signature => buffer.subarray(0, signature.length).equals(signature));

  if (!matches) {
    throw new BadRequestException('Nội dung tệp phải là ảnh JPEG, PNG, WebP hoặc GIF và khớp với phần mở rộng.');
  }
}
