const GUID = require('../Utils/GUID');
const xml = require('../Utils/xml');
const pathUtils = require('../Utils/path');
const logger = require('../Utils/Logger');

function extractModuleList(features) {
   const result = [];

   for (const feature of features) {
      result.push(feature.$.name);
   }

   return result;
}

function extractFeaturesList(features, useCustomPath) {
   const result = [];

   for (const feature of features) {
      const currentFeature = {
         name: feature.$.name
      };

      if (useCustomPath && feature.$.path) {
         currentFeature.path = feature.$.path;
      }

      result.push([currentFeature.name, currentFeature]);
   }

   return result;
}

/**
 * Разобрать блок <typescript>...</typescript>, который содержит элементы вида:
 * <arg key="название" value="значение"/>
 * @param typescript xml узел, содержащий данные.
 * @returns {object} Возвращает словарь свойств блока typescript со значениями "как есть".
 */
function extractTypescriptProperties(typescript) {
   const result = { };

   if (Array.isArray(typescript)) {
      typescript.forEach(({ arg }) => {
         if (Array.isArray(arg)) {
            arg.forEach(({ $ }) => {
               result[$.key] = $.value;
            });
         }
      });
   }

   return result;
}

/**
 * Класс модуль.
 *
 * Объект с настройками TypeScript.
 * @typedef {Object} TypeScriptCfg
 * @property {boolean} [typecheck=true] Включать ли тайпчек.
 */
class Module {
   /**
    * @param cfg.type {String} Тип модуля.
    * @param cfg.id {String} Уникальный идентификатор модуля.
    * @param cfg.name {String} Имя модуля.
    * @param cfg.s3mod {String} Абсолютный путь к s3mod-файлу.
    * @param cfg.path {String} Директория модуля.
    * @param cfg.package {String} Имя пакета, в который входит модуль.
    * @param cfg.kaizen {String} ID кайзен зоны, в которую входит модуль.
    * @param cfg.loadAfter {String[]} Список имён модулей, после которых нужно грузить модуль.
    * @param cfg.repository {Repository} Репозитория, содержащий модуль.
    * @param cfg.revision {String} Стабильная ревизия модуля.
    * @param cfg.description {String} Описание модуля.
    * @param cfg.depends {Object<name, id>} Массив имен модулей, от которых зависит данный модуль.
    * @param cfg.required {Boolean} Модуль необходим для builder.
    * @param cfg.forCDN {Boolean} Является ли модуль CDN хронилящем тестами.
    * @param [cfg.unitTest] {Boolean} Является ли модуль юнит тестами.
    * @param [cfg.enableAutodoc] {Boolean} Включена ли сборка автодоки для модуля.
    * @param [cfg.featuresProvided] {Map<String, Object>} Предоставляемые модулем фичи.
    * @param [cfg.featuresRequired] {Map<String, Object>} Необходимые фичи для модуля.
    * @param [cfg.typescript] {TypeScriptCfg} Объект с настройками TypeScript.
    * @param [cfg.autodoc] {boolean} Содержит ли модуль документацию в новом формате.
    */
   constructor(cfg) {
      this.type = 'module';

      this.id = cfg.id;
      this.name = cfg.name;
      this.s3mod = cfg.s3mod;
      this.path = cfg.path;
      this.dir = pathUtils.dirname(cfg.path);
      this.repository = cfg.repository || null;
      this.revision = cfg.revision || null;
      this.depends = cfg.depends || {};
      this.package = cfg.package;
      this.required = cfg.required;
      this.forCDN = cfg.forCDN;
      this.enableAutodoc = cfg.enableAutodoc;
      this.description = cfg.description || '';
      this.shortHash = cfg.shortHash;

      this.featuresProvided = cfg.featuresProvided && new Map(cfg.featuresProvided);
      this.featuresRequired = cfg.featuresRequired && new Map(cfg.featuresRequired);

      this.loadAfter = cfg.loadAfter;

      this.kaizen = cfg.kaizen;
      this.typescript = cfg.typescript;

      this.validateIds();
   }

   merge(module) {
      this.type = module.type;

      this.id = module.id;
      this.name = module.name;
      this.s3mod = module.s3mod;
      this.path = module.path;
      this.dir = module.dir;
      this.repository = module.repository;
      this.revision = module.revision;
      this.depends = module.depends;
      this.package = module.package;
      this.shortHash = module.shortHash;

      this.required = module.required;
      this.forCDN = module.forCDN;

      this.featuresProvided = module.featuresProvided;
      this.featuresRequired = module.featuresRequired;

      this.loadAfter = module.loadAfter;
      this.typescript = module.typescript;
   }

   /**
    * Обновить ревизию модуля.
    * @returns {void}
    */
   updateRevision() {
      this.revision = this.repository.HEAD;
   }

   /**
    * Получить список измененных файлов в данном модуле.
    * @param revision {String} Коммит от которого искать изменения.
    * @returns {Promise<Object>}
    */
   async getChangedFiles(revision) {
      if (!this.repository) {
         throw new Error(`Module ${this.name} not has Repository instance`);
      }

      const checkPath = `${this.path}/`;
      const allChangedFiles = await this.repository.getChangedFiles(revision);

      const result = {
         changed: allChangedFiles.changed.filter(changedFile => changedFile.startsWith(checkPath)),
         deleted: allChangedFiles.deleted.filter(deletedFile => deletedFile.startsWith(checkPath))
      };

      logger.debug(
         `Changed files for module "${this.name}" and commit "${revision}": ${JSON.stringify(result, null, 3)}`
      );

      return result;
   }

   isMatchedFilter(filter) {
      for (const [name, values] of Object.entries(filter)) {
         if (name === 'repository') {
            if (!values.includes(this.repository.name)) {
               return false;
            }

            continue;
         }

         if (name === 'featuresProvided' && this.featuresProvided) {
            if (!this.featuresProvided) {
               return false;
            }

            if (!(values.some((val) => this.featuresProvided.has(val)))) {
               return false;
            }

            continue;
         }

         if (!values.includes(this[name])) {
            return false;
         }
      }

      return true;
   }

   /**
    * Получить сериализуемую часть инстанса.
    * @returns {Object} Сериализуемое содержимое инстанса.
    */
   serialize() {
      return {
         type: this.type,
         id: this.id,
         name: this.name,
         s3mod: this.s3mod,
         path: this.path,
         repository: this.repository.name || this.repository,
         revision: this.revision,
         depends: this.depends,
         required: this.required,
         forCDN: this.forCDN,
         featuresProvided: this.featuresProvided && [...this.featuresProvided],
         featuresRequired: this.featuresRequired && [...this.featuresRequired],
         loadAfter: this.loadAfter,
         kaizen: this.kaizen,
         package: this.package,
         typescript: this.typescript,
         shortHash: this.shortHash
      };
   }

   buildAst() {
      const ast = {
         ui_module: {
            $: {
               name: this.name,
               id: this.id,
               kaizen_zone: this.kaizen.id,
               responsible: this.kaizen.responsible,
               responsible_uuid: this.kaizen.responsibleUuid,
            },
            description: [
               this.description
            ],
            depends: [
               {
                  module: []
               }
            ]
         }
      };

      for (const [id, name] of Object.entries(this.depends)) {
         ast.ui_module.depends[0].module.push({
            $: {
               name,
               id,
            }
         });
      }

      if (this.forCDN) {
         ast.ui_module.$.for_cdn = '1';
      }

      if (this.enableAutodoc) {
         ast.ui_module.$.autodoc = '1';
      }

      if (this.package) {
         ast.ui_module.$.package = this.package;
      }

      if (this.typescript) {
         ast.ui_module.typescript = [
            {
               arg: [
                  {
                     $: {
                        typecheck: this.typescript.typecheck || "0"
                     }
                  }
               ]
            }
         ];
      }

      return ast;
   }

   validateIds() {
      if (!GUID.isValid(this.id)) {
         throw new Error(`Invalid ID "${this.id}" for the module "${this.name}" at the specified path: ${this.path}`);
      }

      let invalidDeps = '';
      for (const [id, name] of Object.entries(this.depends)) {
         if (!GUID.isValid(id)) {
            invalidDeps += `DepName: "${name}" --- DepID: "${id}"\n`;
         }
      }

      if (invalidDeps) {
         throw new Error(`Invalid dependency ID in the "${this.name}" module at the path: ${this.path}\nInvalid DEPS:\n${invalidDeps}`);
      }
   }

   async save() {
      await xml.writeXmlFile(this.s3mod, this.buildAst());
   }

   static buildModuleFromObject(moduleInfo) {
      const Test = require('./Test');
      const Demo = require('./Demo');
      const UI = require('./UI');
      const BL = require('./BL');

      switch (moduleInfo.type) {
         case 'ui':
            return new UI(moduleInfo);
         case 'test':
            return new Test(moduleInfo);
         case 'demo':
            return new Demo(moduleInfo);
         case 'bl':
            return new BL(moduleInfo);
      }
   }

   static async buildModuleFromXml(path, defaultOptions) {
      const module = await xml.readXmlFile(path);
      const type = module.hasOwnProperty('ui_module') ? 'ui_module' : 'bl_module';
      const moduleInfo = {
         type,
         s3mod: path,
         path: pathUtils.dirname(path),
         id: module[type].$.id,
         name: module[type].$.name,
         depends: {},
         forCDN: module[type].$.for_cdn && module[type].$.for_cdn !== '0',
         required: module[type].$.required && module[type].$.required !== '0',

         kaizen: {
            id: module[type].$.kaizen_zone,
            uuid: module[type].$.kaizen_zone_uuid,
            responsible: module[type].$.responsible,
            responsibleUuid: module[type].$.responsible_uuid
         },
         package: module[type].$.package,
         typescript: extractTypescriptProperties(module[type].typescript),
         ...defaultOptions
      };

      if (module[type].depends && module[type].depends[0]) {
         const depends = module[type].depends[0];

         if (depends.ui_module) {
            depends.ui_module.forEach((item) => {
               moduleInfo.depends[item.$.id] = item.$.name;
            });
         }

         if (depends.module) {
            depends.module.forEach((item) => {
               moduleInfo.depends[item.$.id] = item.$.name;
            });
         }
      }

      if (module[type].features_provided?.[0]?.feature) {
         moduleInfo.featuresProvided = extractFeaturesList(module[type].features_provided[0].feature, true);
      }

      if (module[type].features_required?.[0]?.feature) {
         moduleInfo.featuresRequired = extractFeaturesList(module[type].features_required[0].feature, false);
      }

      if (module[type].load_after && module[type].load_after[0]) {
         moduleInfo.loadAfter = extractModuleList([
            ...(module[type].load_after[0].module || []),
            ...(module[type].load_after[0].bl_module || [])
         ]);
      }

      if (Module.isDemo(moduleInfo.name)) {
         moduleInfo.type = 'demo';

         return Module.buildModuleFromObject(moduleInfo);
      }


      if (module[type].test || module[type].unit_test) {
         const testsInfo = (module[type].test || module[type].unit_test)[0].$ || {};

         moduleInfo.type = 'test';
         moduleInfo.environment = testsInfo.environment;
         moduleInfo.framework = testsInfo.framework;

         return Module.buildModuleFromObject(moduleInfo);
      }

      moduleInfo.type = type === 'ui_module' ? 'ui' : 'bl';

      return Module.buildModuleFromObject(moduleInfo);
   }

   static isDemo(moduleName) {
      return moduleName.endsWith('-demo') || moduleName.endsWith('-Demo');
   }
}

module.exports = Module;
