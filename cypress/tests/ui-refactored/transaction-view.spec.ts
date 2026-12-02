import { Transaction } from "../../../src/models";

// TCC – versão refatorada (cenário refactored).
// Antes: o usuário autenticado era o 1º do seed, a transação curtida era "a primeira
// da lista" e o teste esperava 2 curtidas (1 já existente no seed + 1).
// Agora: o teste cria o próprio usuário, o remetente e as transações via API.

type TransactionViewCtx = {
  user: Cypress.TestUser;
  sender: Cypress.TestUser;
  payment: Transaction;
  pendingRequest: Transaction;
};

describe("Transaction View", function () {
  const ctx = {} as TransactionViewCtx;

  beforeEach(function () {
    cy.resetState();

    cy.intercept("GET", "/transactions*").as("personalTransactions");
    cy.intercept("GET", "/transactions/public*").as("publicTransactions");
    cy.intercept("GET", "/transactions/*").as("getTransaction");
    cy.intercept("PATCH", "/transactions/*").as("updateTransaction");

    cy.intercept("GET", "/checkAuth").as("userProfile");
    cy.intercept("GET", "/notifications").as("getNotifications");
    cy.intercept("GET", "/bankAccounts").as("getBankAccounts");

    // Arrange explícito: usuário autenticado, um remetente, um pagamento recebido
    // (sem curtidas nem comentários) e uma solicitação pendente.
    cy.createTestUser("Viewer").then((user) => (ctx.user = user));
    cy.createTestUser("Sender").then((user) => (ctx.sender = user));
    cy.then(() => {
      cy.createTransactionByApi(ctx.sender, ctx.user, {
        transactionType: "payment",
        amount: 40,
        description: "Pagamento do teste",
      }).then((transaction) => (ctx.payment = transaction));

      cy.createTransactionByApi(ctx.sender, ctx.user, {
        transactionType: "request",
        amount: 15,
        description: "Solicitação do teste",
      }).then((transaction) => (ctx.pendingRequest = transaction));
    });

    cy.then(() => cy.loginByXstate(ctx.user.username, ctx.user.password));

    cy.getBySel("nav-personal-tab").click();
    cy.wait("@personalTransactions");
  });

  it("transactions navigation tabs are hidden on a transaction view page", function () {
    // { force: true } is a workaround for https://github.com/cypress-io/cypress/issues/29776
    cy.getBySelLike("transaction-item").first().click({ force: true });
    cy.location("pathname").should("include", "/transaction");
    cy.getBySel("nav-transaction-tabs").should("not.exist");
    cy.getBySel("transaction-detail-header").should("be.visible");
  });

  it("likes a transaction", function () {
    cy.visit(`/transaction/${ctx.payment.id}`);
    cy.wait("@getTransaction");

    // A transação foi criada pelo teste: começa sem curtidas.
    cy.getBySelLike("like-count").should("contain", 0);
    cy.getBySelLike("like-button").click();
    cy.getBySelLike("like-count").should("contain", 1);
    cy.getBySelLike("like-button").should("be.disabled");
  });

  it("comments on a transaction", function () {
    cy.visit(`/transaction/${ctx.payment.id}`);
    cy.wait("@getTransaction");

    const comments = ["Thank you!", "Appreciate it."];

    comments.forEach((comment, index) => {
      cy.getBySelLike("comment-input").type(`${comment}{enter}`);
      cy.getBySelLike("comments-list").children().eq(index).contains(comment);
    });

    cy.getBySelLike("comments-list").children().should("have.length", comments.length);
  });

  it("accepts a transaction request", function () {
    cy.visit(`/transaction/${ctx.pendingRequest.id}`);
    cy.wait("@getTransaction");

    cy.getBySelLike("accept-request").click();
    cy.wait("@updateTransaction").its("response.statusCode").should("equal", 204);
    cy.getBySelLike("accept-request").should("not.exist");
    cy.getBySel("transaction-detail-header").should("be.visible");
  });

  it("rejects a transaction request", function () {
    cy.visit(`/transaction/${ctx.pendingRequest.id}`);
    cy.wait("@getTransaction");

    cy.getBySelLike("reject-request").click();
    cy.wait("@updateTransaction").its("response.statusCode").should("equal", 204);
    cy.getBySelLike("reject-request").should("not.exist");
    cy.getBySel("transaction-detail-header").should("be.visible");
  });

  it("does not display accept/reject buttons on completed request", function () {
    // Arrange: o próprio teste conclui a solicitação via API antes de abri-la.
    cy.request("PATCH", `${Cypress.expose("apiUrl")}/transactions/${ctx.pendingRequest.id}`, {
      requestStatus: "accepted",
    });

    cy.visit(`/transaction/${ctx.pendingRequest.id}`);

    cy.wait("@getNotifications");
    cy.getBySel("transaction-detail-header").should("be.visible");
    cy.getBySel("transaction-accept-request").should("not.exist");
    cy.getBySel("transaction-reject-request").should("not.exist");
  });
});
