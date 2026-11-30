import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { TERMS_VERSION } from '@/services/auth.service'
import { mailto, site } from '@/lib/site'
import { paths } from '@/routes/paths'

/**
 * Resumos informativos, sem valor de texto legal. Os textos jurídicos definitivos dependem de validação
 * por jurista/DPO e da AIPD (docs/08-security/privacy.md): até lá, só se afirma o que a documentação já fixa.
 */
function Notice() {
  return (
    <p className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
      Resumo informativo (versão {TERMS_VERSION}). O texto legal definitivo está em revisão jurídica e será publicado
      antes do lançamento.
    </p>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  )
}

export function TermsContent() {
  return (
    <div className="flex flex-col gap-6">
      <Notice />
      <Block title="O que é o Vita Family">
        <p className="text-muted">
          Uma ferramenta para organizar e acompanhar a saúde individual e familiar (receitas, medicação, consultas,
          exames e documentos). Não presta cuidados de saúde, não faz diagnósticos e não substitui o aconselhamento
          médico.
        </p>
      </Block>
      <Block title="A sua conta">
        <p className="text-muted">
          É responsável pela confidencialidade da sua palavra-passe e pelos dados que regista. Os tutores respondem
          pelos perfis dos dependentes que gerem.
        </p>
      </Block>
      <Block title="Idade para ter acesso">
        <p className="text-muted">
          Não deve ser dado acesso à aplicação a quem não atingiu a maioridade (18 anos). Até lá, é o pai, a mãe ou o
          tutor quem deve gerir a informação. Se, apesar disso, o acesso for dado, a responsabilidade é de quem o deu e
          a {site.operator} não se responsabiliza, na medida permitida por lei.
        </p>
      </Block>
      <Block title="Clínicas">
        <p className="text-muted">
          As clínicas ligadas ao Vita Family usam portais próprios. Só acedem aos seus dados com o seu
          consentimento, que pode retirar a qualquer momento.
        </p>
      </Block>
      <Block title="Operador">
        <p className="text-muted">
          O serviço é operado por {site.operator}. Para questões, use a página de{' '}
          <Link to={paths.contact} className="font-semibold text-primary hover:underline">
            contacto
          </Link>
          .
        </p>
      </Block>
    </div>
  )
}

export function PrivacyContent() {
  return (
    <div className="flex flex-col gap-6">
      <Notice />
      <Block title="Quem trata os seus dados">
        <p className="text-muted">
          O responsável pelo tratamento é {site.operator}. Os dados de saúde que as clínicas registam nos seus próprios
          sistemas são tratados pela clínica, que é a responsável por esse registo.
        </p>
      </Block>
      <Block title="Que dados tratamos">
        <p className="text-muted">
          Dados da conta, da estrutura familiar e de saúde (alergias, condições, receitas, medicação, consultas,
          exames e documentos). Os dados de saúde são tratados com o seu consentimento explícito.
        </p>
      </Block>
      <Block title="Com quem partilhamos">
        <ul className="list-disc pl-5 text-muted">
          <li>Por defeito, ninguém: o perfil de saúde é privado.</li>
          <li>Com a família, por categoria, conforme a partilha que escolher.</li>
          <li>Com uma clínica, só se a ligar e consentir, por clínica e revogável.</li>
        </ul>
      </Block>
      <Block title="Os seus direitos">
        <p className="text-muted">
          Pode aceder, exportar, corrigir e apagar os seus dados, retirar consentimentos e eliminar a conta, nas
          definições da app (veja{' '}
          <Link to={paths.accountDeletion} className="font-semibold text-primary hover:underline">
            como eliminar a conta
          </Link>
          ). Para outros pedidos, use o{' '}
          <Link to={paths.contact} className="font-semibold text-primary hover:underline">
            contacto
          </Link>
          .
        </p>
      </Block>
      <Block title="Uso dos dados">
        <p className="text-muted">
          Os dados da app não são usados para publicidade nem para decidir preço, subscrição ou cobertura de seguros.
        </p>
      </Block>
    </div>
  )
}

/**
 * Como pedir a eliminação da conta (página pública exigida pelas lojas de apps). Só afirma o que o sistema faz:
 * UC-ACC-05, BR-ACC-06/07 e os prazos de docs/08-security/privacy.md.
 */
export function AccountDeletionContent() {
  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted">
        Pode pedir a eliminação da sua conta do {site.name}, serviço operado por {site.operator}.
      </p>
      <Block title="Na app (contas de família)">
        <ol className="list-decimal pl-5 text-muted">
          <li>Entre na sua conta.</li>
          <li>Abra Perfil, depois Avisos e privacidade, depois Privacidade.</li>
          <li>Se quiser guardar uma cópia, peça primeiro a exportação dos seus dados.</li>
          <li>Toque em «Eliminar conta» e confirme com a sua palavra-passe.</li>
        </ol>
        <p className="text-muted">
          Se for o único tutor de um dependente ou o único administrador de uma família com outros membros, tem de
          passar essa função a outra pessoa primeiro. As contas de dependentes são eliminadas pelo tutor ou pelo
          administrador da família.
        </p>
      </Block>
      <Block title="Por e-mail">
        <p className="text-muted">
          Se não consegue entrar na app, ou se tem uma conta de profissional, escreva para{' '}
          <a
            href={mailto('Eliminar conta', 'Peço a eliminação da minha conta Vita Family.')}
            className="font-semibold text-primary hover:underline"
          >
            {site.contactEmail}
          </a>{' '}
          a partir do endereço de e-mail da conta, com o assunto «Eliminar conta». Não envie palavras-passe nem dados
          de saúde.
        </p>
      </Block>
      <Block title="O que é apagado">
        <p className="text-muted">
          A conta, os seus dados de saúde, os seus documentos e o que é seu em cada família. Uma família em que é o
          único membro também é eliminada. A eliminação é definitiva.
        </p>
      </Block>
      <Block title="O que se mantém">
        <ul className="list-disc pl-5 text-muted">
          <li>Registos de auditoria, anonimizados, durante um máximo de 24 meses.</li>
          <li>Cópias de segurança, que expiram no prazo máximo de 30 dias.</li>
          <li>O que uma clínica registou nos seus próprios registos, pelos quais é responsável.</li>
        </ul>
      </Block>
    </div>
  )
}
