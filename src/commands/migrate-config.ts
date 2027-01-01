// Renames former names in the settings file. The window runs it before it reads the settings.
import { migrateConfigFile } from '../config/config-migration.ts';

migrateConfigFile();
