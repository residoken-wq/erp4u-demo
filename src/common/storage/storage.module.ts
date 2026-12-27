import { DynamicModule, Global, Module, Provider } from '@nestjs/common';
import * as path from 'path';
import {
  normalizeProviderOverride,
  ProviderOverride,
} from '../utils/provider-override.util';
import {
  FILE_STORAGE,
  FileStorage,
  PRIVATE_FILE_STORAGE,
} from './file-storage.interface';
import {
  LOCAL_STORAGE_OPTIONS,
  LocalFileStorage,
  LocalFileStorageOptions,
} from './local-file-storage.service';

export interface StorageModuleOptions extends LocalFileStorageOptions {
  fileStorage?: ProviderOverride<FileStorage>;
  privateFileStorage?: ProviderOverride<FileStorage>;
  privateBaseDir?: string;
  privatePublicPrefix?: string;
}

const DEFAULT_STORAGE_PROVIDERS: Provider[] = [
  LocalFileStorage,
  {
    provide: FILE_STORAGE,
    useExisting: LocalFileStorage,
  },
  {
    provide: PRIVATE_FILE_STORAGE,
    useFactory: () =>
      new LocalFileStorage({
        baseDir: path.join(process.cwd(), 'private'),
        publicPrefix: '/api/files',
      }),
  },
];

@Global()
@Module({
  providers: DEFAULT_STORAGE_PROVIDERS,
  exports: [FILE_STORAGE, PRIVATE_FILE_STORAGE, LocalFileStorage],
})
export class StorageModule {
  static forRoot(options: StorageModuleOptions = {}): DynamicModule {
    const storageProvider: Provider = options.fileStorage
      ? normalizeProviderOverride(FILE_STORAGE, options.fileStorage)
      : {
          provide: FILE_STORAGE,
          useExisting: LocalFileStorage,
        };

    const privateStorageProvider: Provider = options.privateFileStorage
      ? normalizeProviderOverride(PRIVATE_FILE_STORAGE, options.privateFileStorage)
      : {
          provide: PRIVATE_FILE_STORAGE,
          useFactory: () =>
            new LocalFileStorage({
              baseDir: options.privateBaseDir || path.join(process.cwd(), 'private'),
              publicPrefix: options.privatePublicPrefix ?? '/api/files',
            }),
        };

    const providers: Provider[] = [
      {
        provide: LOCAL_STORAGE_OPTIONS,
        useValue: {
          baseDir: options.baseDir,
          publicPrefix: options.publicPrefix,
        },
      },
      LocalFileStorage,
      storageProvider,
      privateStorageProvider,
    ];

    return {
      module: StorageModule,
      global: true,
      providers,
      exports: [FILE_STORAGE, PRIVATE_FILE_STORAGE, LocalFileStorage],
    };
  }
}
