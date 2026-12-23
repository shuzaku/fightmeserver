var Article = require("../models/articles");
var ObjectId = require('mongoose').Types.ObjectId;
var withCallback = require('../utils/with-callback');

// Add new article
function addArticle(req, res) {
  var Title = req.body.Title;
  var FeaturedImage = req.body.FeaturedImage
  var Content = req.body.Content;
  var AuthorId =  new ObjectId(req.body.AuthorId);

  var new_article = new Article({
    Title: Title,
    FeaturedImage: FeaturedImage,
    Content: Content,
    AuthorId: AuthorId
  })

  withCallback(new_article.save(), function (error, article) {
    if (error) {
      console.log(error)
    }
    res.send({
      success: true,
      message: 'Post saved successfully!',
    })
  })
};

// Fetch all articles
function getArticles(req, res) {
  withCallback(Article.find({}, 'Title FeaturedImage Content AuthorId').sort({ _id: -1 }), function (error, articles) {
    if (error) { console.error(error); }
    res.send({
      articles: articles
    })
  })
}

// Fetch single article
function getArticle(req, res) {
  withCallback(Article.findById(req.params.id, 'Title FeaturedImage Content AuthorId'), function (error, article) {
    if (error) { console.error(error); }
    res.send(article)
  })
}

// Update a article
function updateArticle(req, res) {
  var db = req.db;
  withCallback(Article.findById(req.params.id, 'Title FeaturedImage Content AuthorId'), function (error, article) {
    if (error) { console.error(error); }

    article.Title = req.body.Title;
    article.FeaturedImage = req.body.FeaturedImage;
    article.Content = req.body.Content;
    article.AuthorId = req.body.AuthorId;

    withCallback(article.save(), function (error) {
      if (error) {
        console.log(error)
      }
      res.send({
        success: true
      })
    })
  })
}

// Delete a article
function deleteArticle(req, res) {
  withCallback(Article.deleteOne({
    _id: req.params.id
  }), function (err, article) {
    if (err)
      res.send(err)
    res.send({
      success: true
    })
  })
}

module.exports = { addArticle, getArticles, getArticle, updateArticle, deleteArticle}