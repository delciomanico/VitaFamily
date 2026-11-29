// Torna visível um job agendado: regista o resultado quando houve atividade e a falha quando rebenta (o pg-boss guarda-a na base de dados, mas não
// a escreve nos registos). O resultado só deve ter contagens, nunca dados pessoais.

export interface JobLogger {
  info(data: object, message: string): void;
  error(data: object, message: string): void;
}

export function loggedJob<T extends object>(name: string, job: () => Promise<T>, active: (result: T) => boolean, logger?: JobLogger): () => Promise<T> {
  return async () => {
    try {
      const result = await job();
      if (active(result)) logger?.info({ ...result }, `${name}_done`);
      return result;
    } catch (err) {
      logger?.error({ err }, `${name}_failed`);
      throw err;
    }
  };
}
